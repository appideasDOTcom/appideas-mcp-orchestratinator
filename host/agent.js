/**
 * One desk's Claude Code, driven through its programmatic interface.
 *
 * costmo's ruling, 2026-11-22: the window layer (a tmux pane per desk, its
 * screen read and typed into) is replaced by this, one system, no switch.
 * The layer it replaces broke every couple of days, each time a Claude Code
 * update moved a screen (docs/robustness-review.md). Here nothing is read
 * off a screen: Claude Code runs as
 *
 *   claude -p --input-format stream-json --output-format stream-json
 *          --verbose --permission-prompt-tool stdio --replay-user-messages
 *
 * and every exchange is a JSON line. Measured on 2.1.330 before any of this
 * was written (docs/stream-json-spike.md, both spikes):
 *
 *   a message       a `user` record in; echoed back with the uuid we gave it
 *                   and `isReplay: true` the moment Claude Code takes it,
 *                   idle or mid-turn (that echo is the delivery receipt);
 *                   the turn ends in a `result` record
 *   a permission    a `control_request` `can_use_tool` out (tool, input,
 *                   description, `permission_suggestions`); answered with a
 *                   `control_response` (`behavior: allow` with the input,
 *                   or `deny` with a message). The plugin's own permission
 *                   hook does not raise it a second time
 *   a question      the same request for AskUserQuestion, its questions in
 *                   the input; answered by allowing it with `answers` added
 *   commands        /compact, /clear, /cost typed as messages work
 *                   (`status: compacting` and `compact_boundary`;
 *                   `conversation_reset` with the new id); /model is the
 *                   `set_model` control, effort `apply_flag_settings`,
 *                   /btw `side_question`, the MCP reconnect `mcp_reconnect`,
 *                   stop `interrupt`
 *   a resume        `--resume <id>`, the same session, which a terminal can
 *                   also resume once this process has ended
 *
 * This module knows the protocol and the process. It knows nothing of
 * desks, the board or the floor; host/index.js does.
 */
import { spawn, execFile, execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { spawnPlan } from './plan.js';

// Where they lived until 0.19.9 (host/plan.js).
export { winQuote, spawnPlan } from './plan.js';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

export const CLAUDE = process.env.ORCH_HOST_CLAUDE ?? 'claude';
/** How long a control request is given before it is said to have no answer. */
export const CONTROL_TIMEOUT_MS = Number(process.env.ORCH_CONTROL_TIMEOUT_MS ?? 20_000);
/** How long a message is given to be taken (its echo) before send() says so. */
export const TAKEN_TIMEOUT_MS = Number(process.env.ORCH_TAKEN_TIMEOUT_MS ?? 30_000);
/** How long a stopping process is given to leave before it is killed. */
export const STOP_GRACE_MS = Number(process.env.ORCH_STOP_GRACE_MS ?? 5_000);
/** How long a foreground command runs before the desk reads as waiting on
 *  it (0.17.6, site-designer's ~10 s): a quick ls is work, a test run is a wait. */
export const COMMAND_WAIT_MS = Number(process.env.ORCH_COMMAND_WAIT_MS ?? 10_000);
/** The tools whose foreground run is a command being waited on. A subagent
 *  (Agent) is not one: its own turns reach the floor while it runs. */
const COMMAND_TOOLS = new Set(['Bash', 'PowerShell']);
/** A tool call's short words: Claude Code's own description, else the
 *  command's first line. */
function toolLabel(input) {
  const d = typeof input?.description === 'string' ? input.description.trim() : '';
  if (d) return d.slice(0, 120);
  const c = typeof input?.command === 'string' ? input.command.trim().split('\n')[0] : '';
  return c ? c.slice(0, 120) : null;
}

/** The command line, one place. `resume`, `mcpConfig` and `permissionMode` are optional.
 *  `mcpConfig` is one file or JSON text, or a list of them: Claude Code's
 *  --mcp-config takes several, and adds each to the folder's own binding. */
export function agentArgs({ resume = null, mcpConfig = null, model = null, permissionMode = null } = {}) {
  return [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--permission-prompt-tool', 'stdio',
    '--replay-user-messages',
    // The mode the desk runs in (Desk.modeFor): left out only when the
    // person's settings name one, which Claude Code then applies itself.
    // Left out on 0.15.0 always, so Claude Code ran `default` and every desk
    // taken over from an `auto` window asked about every tool (costmo,
    // 2026-11-23; measured on 2.1.331: init `default` without the flag,
    // `auto` with it). Before --resume, so a command line still ends in the
    // conversation it resumes.
    ...(permissionMode ? ['--permission-mode', permissionMode] : []),
    ...(resume ? ['--resume', resume] : []),
    ...(mcpConfig && [].concat(mcpConfig).length ? ['--mcp-config', ...[].concat(mcpConfig)] : []),
    ...(model ? ['--model', model] : []),
  ];
}

/**
 * A user message as the input stream takes it. `before`: the board's notes
 * that ride in front of it (OR-222), each its own text block, so the
 * transcript reader files each as an agents-only line and the words alone as
 * the person's (readTranscript's block rule; measured on 2.1.358 for a
 * message taken at once and one taken mid-turn).
 */
export function userLine(text, uuid, before = []) {
  const content = before.length ? [...before.map((t) => ({ type: 'text', text: t })), { type: 'text', text }] : text;
  return `${JSON.stringify({ type: 'user', uuid, message: { role: 'user', content } })}\n`;
}

/** A control request, and the answer to one Claude Code sent us. */
export function controlLine(requestId, request) {
  return `${JSON.stringify({ type: 'control_request', request_id: requestId, request })}\n`;
}
export function answerLine(requestId, response) {
  return `${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } })}\n`;
}

/**
 * What a turn used, from its `result` record: `{ tokens_in, tokens_out,
 * cost_usd, model }`, or null (OR-5, measurement M2 on 2.1.357).
 *
 * Read from `model_usage_since_last_result` and from nothing else of the
 * record: that one is the turn's own and has its subagents in it. `usage`
 * is the main thread's alone, and `total_cost_usd` and `modelUsage` count
 * from the process's start, so a turn's share of either is a subtraction
 * across a restart nobody can make.
 *
 * It is an object keyed by model id. What went in is what was sent, read
 * from the cache and written to it, of every model; `model` is the ids in
 * order, joined by a comma. One that is not there, or holds a number that
 * is not one, gives null: half a count would be read as a whole one.
 */
export function usageOf(by) {
  if (!by || typeof by !== 'object' || Array.isArray(by)) return null;
  const models = Object.keys(by).sort();
  if (!models.length) return null;
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  let tokensIn = 0;
  let tokensOut = 0;
  let cost = 0;
  for (const id of models) {
    const u = by[id];
    if (!u || typeof u !== 'object') return null;
    // The two of the cache are 0 when a Claude Code leaves them out.
    const parts = [n(u.inputTokens), n(u.cacheReadInputTokens ?? 0), n(u.cacheCreationInputTokens ?? 0), n(u.outputTokens), n(u.costUSD)];
    if (parts.includes(null)) return null;
    tokensIn += parts[0] + parts[1] + parts[2];
    tokensOut += parts[3];
    cost += parts[4];
  }
  return { tokens_in: tokensIn, tokens_out: tokensOut, cost_usd: cost, model: models.join(',') };
}

/**
 * What one output record means to the host, or null for one it has no use
 * for (rate limits, stream deltas, hook progress). Pure, so the suite can
 * hold every reading without a process.
 */
export function readRecord(r) {
  if (!r || typeof r !== 'object') return null;
  if (r.type === 'system' && r.subtype === 'init') {
    return { kind: 'init', session_id: r.session_id ?? null, model: r.model ?? null, mode: r.permissionMode ?? null, version: r.claude_code_version ?? null };
  }
  // The receipt. Claude Code says `command_lifecycle` `queued` with our
  // message's uuid the moment it has the message, then `started` and
  // `completed` (2.1.330, measured 2026-11-22). The echo (`isReplay`) comes
  // only when the message is written into the conversation, which for a
  // message that starts a long reply is when the reply ends: a first message
  // on an idle desk was echoed 14 s later, with the result. Waiting on the
  // echo alone said "not taken" after 30 s about every message whose reply
  // took longer. The echo stays a receipt too, for a Claude Code that does
  // not send lifecycle records.
  if (r.type === 'command_lifecycle') return { kind: 'taken', uuid: r.command_uuid ?? null, state: r.state ?? null };
  if (r.type === 'user' && r.isReplay) return { kind: 'taken', uuid: r.uuid ?? null, state: 'echo' };
  if (r.type === 'result') {
    // `used`: what the turn used, as Claude Code wrote it and not looked at
    // here. It is counted (usageOf) only where somebody is to be told, and
    // nobody is while no add-on reads the work record (Desk, 'result').
    return { kind: 'result', ok: !r.is_error, subtype: r.subtype ?? null, text: typeof r.result === 'string' ? r.result : '', session_id: r.session_id ?? null, ...(r.model_usage_since_last_result === undefined ? {} : { used: r.model_usage_since_last_result }) };
  }
  // /clear. Its `new_conversation_id` is NOT the new session's id: the init
  // that follows names that, and only that id is on disk (the protocol
  // probe, 2026-11-22, 2.1.330: reset 0e0457e3…, init and transcript
  // 5c414aac…; the spike's run had the same split, misread when this was
  // written). So a reset carries no session, and the next init moves us.
  if (r.type === 'conversation_reset') return { kind: 'reset', conversation: r.new_conversation_id ?? null };
  if (r.type === 'system' && r.subtype === 'status') {
    // permissionMode: what Claude Code runs in now. Said at startup when it
    // could not run the mode it was asked for (2.1.331: auto disabled, it
    // starts in default and says so here, before any message).
    return { kind: 'status', status: r.status ?? null, compact: r.compact_result ?? null, mode: r.permissionMode ?? null };
  }
  if (r.type === 'system' && r.subtype === 'compact_boundary') return { kind: 'compacted' };
  // A background job started or ended: Claude Code says the whole list each
  // time (2.1.332, measured 2026-12-03 with a run_in_background Bash:
  // `background_tasks_changed` with one task, task_type local_bash and its
  // description, then \`tasks: []\` 24 s after the turn's result, as the job
  // ended and its notification started a turn of its own).
  if (r.type === 'system' && r.subtype === 'background_tasks_changed') {
    const tasks = (Array.isArray(r.tasks) ? r.tasks : []).filter((t) => t && typeof t === 'object')
      .map((t) => ({ id: String(t.task_id ?? t.run_id ?? ''), type: t.task_type ?? null, label: typeof t.description === 'string' && t.description.trim() ? t.description.trim().slice(0, 120) : null }));
    return { kind: 'background', tasks };
  }
  // A foreground command starting, and tool calls ending, in the
  // conversation's own records (a subagent's carry parent_tool_use_id and are
  // its own work, said on the floor as it goes). One run in the background
  // is the list above's.
  if (r.type === 'assistant' && !r.parent_tool_use_id && Array.isArray(r.message?.content)) {
    const tools = r.message.content
      .filter((c) => c?.type === 'tool_use' && COMMAND_TOOLS.has(c.name) && c.input?.run_in_background !== true)
      .map((c) => ({ id: c.id ?? null, name: c.name, label: toolLabel(c.input) }));
    return tools.length ? { kind: 'tool_start', tools } : null;
  }
  if (r.type === 'user' && !r.parent_tool_use_id && Array.isArray(r.message?.content)) {
    const ids = r.message.content.filter((c) => c?.type === 'tool_result' && c.tool_use_id).map((c) => c.tool_use_id);
    return ids.length ? { kind: 'tool_end', ids } : null;
  }
  if (r.type === 'control_request') {
    const q = r.request ?? {};
    if (q.subtype === 'can_use_tool' && q.tool_name === 'AskUserQuestion') {
      return { kind: 'question', request_id: r.request_id, input: q.input ?? {}, questions: q.input?.questions ?? [], agent: q.agent_id ?? null };
    }
    if (q.subtype === 'can_use_tool') {
      return {
        kind: 'permission', request_id: r.request_id, tool: q.tool_name ?? 'tool', title: q.display_name ?? q.tool_name ?? 'tool',
        input: q.input ?? {}, description: q.description ?? null, suggestions: q.permission_suggestions ?? [],
        // A subagent's ask names it (`agent_id`, the id its transcript and
        // meta file carry; absent for the conversation's own: 2.1.330,
        // measured 2026-11-23 for task 352).
        agent: q.agent_id ?? null,
        // The tool call it asks about (ask-probe.mjs read it on a real ask):
        // a command does not count as waited on while its own permission
        // stands (QA's L2 on #79).
        ...(q.tool_use_id ? { tool_use_id: q.tool_use_id } : {}),
      };
    }
    // Anything else Claude Code asks of the host: a dialog it would have
    // drawn (`request_user_dialog`), or a request this host does not know.
    // Never left hanging: the host puts it on the desk or refuses it.
    return { kind: 'ask', request_id: r.request_id, subtype: q.subtype ?? null, request: q };
  }
  // Claude Code withdrawing what it asked: an interrupt while a permission
  // or question stands is answered with \`control_cancel_request\` naming the
  // ask, then the turn's result (QA, measured on 2.1.330, msg 4100). Read
  // as nothing, the dead ask stayed in \`asks\` and every later message was
  // refused "waiting on an answer" while the floor showed a prompt Claude
  // Code had withdrawn.
  if (r.type === 'control_cancel_request') return { kind: 'cancelled', request_id: r.request_id ?? r.request?.request_id ?? null };
  if (r.type === 'control_response') {
    const p = r.response ?? {};
    return { kind: 'answered', request_id: p.request_id ?? null, ok: p.subtype === 'success', response: p.response ?? null, error: p.error ?? null };
  }
  return null;
}

/**
 * One running Claude Code. Events:
 *   init      { session_id, model, mode, version }   a session began (start, resume, /clear)
 *   taken     { uuid }                                a message was taken
 *   result    { ok, subtype, text, session_id }       a turn ended
 *   reset     { session_id }                          /clear made a new conversation
 *   status    { status, compact, mode }               compacting began or ended; the mode it runs in
 *   permission, question, ask                         Claude Code asks the host something
 *   waiting   { kind, count, label, since } | null  what it waits on changed (waitingNow)
 *   exit      { code, signal, stderr }                the process is gone
 */
export class Agent extends EventEmitter {
  constructor({ cwd, env = process.env, resume = null, mcpConfig = null, model = null, permissionMode = null, claude = CLAUDE, shell = null, commandWaitMs = COMMAND_WAIT_MS } = {}) {
    super();
    this.commandWaitMs = commandWaitMs;
    this.cwd = cwd;
    this.env = env;
    this.args = agentArgs({ resume, mcpConfig, model, permissionMode });
    this.claude = claude;
    // Started through the person's shell where there is one, as the windows
    // were (`default-shell -c`): its startup files are part of what Claude
    // Code has, and a credential exported in ~/.zshenv is otherwise missing
    // (F1 of the 0.14.5 review). `exec`, so the pid is Claude Code's own.
    this.shell = shell;
    this.child = null;
    this.sessionId = resume;
    this.working = false;       // a turn is running: from a taken message to its result
    this.exited = null;         // { code, signal, stderr } once gone
    this.controls = new Map();  // request_id -> { resolve, timer }
    this.takenWaits = new Map(); // uuid -> { resolve, timer }
    this.sentIds = new Set();   // the uuids of the messages this host wrote: only theirs are receipts
    this.asks = new Map();      // request_id -> what Claude Code is waiting on us for
    this.stderr = '';
    this.bg = new Map();        // background task id -> { label, since }
    this.fg = new Map();        // foreground command's tool_use id -> { label, since }
    this.waitSaid = 'null';     // the last \`waiting\` said, as JSON
    this.waitTimer = null;
  }

  get pid() { return this.child?.pid ?? null; }
  get alive() { return !!this.child && !this.exited; }

  start() {
    if (this.child) return this;
    const [cmd, argv, opts] = spawnPlan(this.claude, this.args, this.shell);
    // Detached on Windows (0.19.7, item 6; costmo, "Fix Windows too"): Node
    // puts every child it starts there in a job that ends with the parent,
    // so a host killed outright took its desks' Claude Codes with it, mid-turn,
    // and a message queued behind the turn stood "queued" for good
    // (core-windows, measured on 2.1.346: the child dead within 3 s;
    // detached, alive). Out of the job it finishes its turn as on a Mac, and
    // the next run takes it up (Host.adoptLeftover). The host's own stop
    // still ends it (stop(), kill()). Not on a Mac or Linux, where a child
    // outlives its parent already and a new process group would change who
    // a terminal's signals reach.
    this.child = spawn(cmd, argv, { cwd: this.cwd, env: this.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...(process.platform === 'win32' ? { detached: true } : {}), ...opts });
    this.child.on('error', (err) => this.gone({ code: null, signal: null, error: err.message }));
    this.child.stderr.on('data', (d) => { this.stderr = (this.stderr + d).slice(-4000); });
    this.child.stdin.on('error', () => { /* a write to a process that has left: exit says it */ });
    createInterface({ input: this.child.stdout }).on('line', (line) => this.line(line));
    this.child.on('exit', (code, signal) => this.gone({ code, signal }));
    // No job of its own on Windows, deliberately: what its tools leave
    // running in the background outlives every end of the desk, a Leave and
    // a quit included, as on a Mac (costmo, 0.19.9 review: "Back to 0.19.8
    // = Mac"). A job was built (P18) and measured on real Claude Code: in a
    // job that allows no breakaway, a `&` command dies with claude.exe on
    // every exit, a Start new and a crash too, whatever the host asks; in
    // one that allows it, the command leaves the job at once and a Leave
    // cannot reach it (core-windows, 2.1.346). host/deskjob.js
    // has the readings.
    return this;
  }

  line(line) {
    let r;
    // A line that is not JSON is skipped, and said (QA, task 344 R5): were it
    // a request, the turn would wait on an answer nobody knew was asked. The
    // first few a process, so a stream gone wrong cannot flood the log.
    try { r = JSON.parse(line); } catch { if ((this.garbled = (this.garbled ?? 0) + 1) <= 5 && line.trim()) this.emit('garbled', line.slice(0, 200)); return; }
    const m = readRecord(r);
    this.emit('record', r);
    if (!m) return;
    switch (m.kind) {
      case 'init': this.sessionId = m.session_id ?? this.sessionId; break;
      case 'taken': {
        // A message taken means a turn: it starts one on an idle process,
        // and a running one is working already. Only `queued`, `started`
        // and the echo say that. `completed` and `cancelled` are the end of
        // one message and come after the turn's result (2.1.330, measured
        // 2026-11-22: completed 2 ms after a result; cancelled after a
        // signed-out turn's), so read as a turn starting they left the
        // process working with nothing running. The result says when a
        // turn ends.
        if (m.state !== 'queued' && m.state !== 'started' && m.state !== 'echo') break;
        // Only a message this host wrote is a turn. Claude Code writes a
        // user record of its own for a local command run by a control
        // request, echoed like a message: a desk's `set_model` after a turn
        // came back as `<local-command-stdout>Set model to …` with no turn
        // and no result after it (2.1.339, measured 2026-12-09 through the
        // host: Model… then New session, the reopen refused "in the middle
        // of a turn" for ever). Read as taken, it left the process working
        // until the next real message.
        if (!this.sentIds.has(m.uuid)) break;
        this.working = true;
        const w = this.takenWaits.get(m.uuid);
        if (w) { clearTimeout(w.timer); this.takenWaits.delete(m.uuid); w.resolve({ ok: true, uuid: m.uuid }); }
        break;
      }
      // A turn that has ended asks nothing of its own: an ask of the
      // conversation's left over is dead, and is said gone by whoever listens
      // for 'cancelled'. A subagent's is not: a background subagent goes on
      // after its parent's turn has ended, and its ask is still waited on
      // (QA, a real 2.1.330 at patch E: cleared here, the subagent waited on
      // a permission nobody could see, its work never done, and the desk
      // took messages as if nothing stood). Withdrawn, it comes as its own
      // control_cancel_request.
      case 'result': {
        this.working = false;
        // A turn that ended runs no foreground command (an interrupt ends one
        // with no tool_result of its own).
        if (this.fg.size) { this.fg.clear(); this.noteWaiting(); }
        if (m.session_id) this.sessionId = m.session_id;
        for (const [id, ask] of [...this.asks]) {
          if (ask.agent) continue;
          this.asks.delete(id);
          this.emit('cancelled', { kind: 'cancelled', request_id: id });
        }
        this.armHeld();
        break;
      }
      case 'background': {
        const seen = new Map(this.bg);
        this.bg = new Map(m.tasks.map((t) => [t.id, seen.get(t.id) ?? { label: t.label, since: Date.now() }]));
        this.noteWaiting();
        return;
      }
      case 'tool_start':
        for (const t of m.tools) if (t.id) this.fg.set(t.id, { label: t.label, name: t.name, since: Date.now() });
        this.noteWaiting();
        return;
      case 'tool_end':
        for (const id of m.ids) this.fg.delete(id);
        this.noteWaiting();
        return;
      case 'cancelled': { const ask = this.asks.get(m.request_id); this.asks.delete(m.request_id); this.restartAsked(ask); this.armHeld(); break; }
      case 'reset': this.sessionId = null; break;
      case 'permission': case 'question': case 'ask': this.asks.set(m.request_id, m); if (m.kind === 'permission') this.noteWaiting(); break;
      case 'answered': {
        const w = this.controls.get(m.request_id);
        if (w) { clearTimeout(w.timer); this.controls.delete(m.request_id); w.resolve(m.ok ? { ok: true, response: m.response } : { ok: false, error: m.error ?? 'refused' }); }
        return;
      }
      default: break;
    }
    this.emit(m.kind, m);
  }

  write(s) {
    if (!this.alive) return false;
    try { this.child.stdin.write(s); return true; } catch { return false; }
  }

  /** Send a message. Resolves once Claude Code has taken it, or says why not. */
  send(text, { timeoutMs = TAKEN_TIMEOUT_MS, before = [] } = {}) {
    const uuid = randomUUID();
    this.sentIds.add(uuid);
    if (this.sentIds.size > 200) this.sentIds.delete(this.sentIds.values().next().value);
    if (!this.alive) return Promise.resolve({ ok: false, code: 'no_process', error: 'the desk\'s Claude Code is not running' });
    // While it waits on an answer, Claude Code does not take a message: it
    // is taken only once the ask is answered (the protocol probe,
    // 2026-11-22, 2.1.330). So it is written now and held: answered at once
    // as `held`, with `taken` settling when Claude Code takes it, and the
    // 30 s receipt clock starting only once nothing is asked (armHeld). It
    // used to be refused, and with prompts arriving several a second a
    // message sent from the floor met one nearly every time and never
    // reached the desk (costmo, 2026-11-23, F17).
    if (this.asks.size) {
      const w = { resolve: null, timer: null, held: true, timeoutMs, uuid };
      const taken = new Promise((res) => { w.resolve = res; });
      this.takenWaits.set(uuid, w);
      if (!this.write(userLine(text, uuid, before))) { this.takenWaits.delete(uuid); return Promise.resolve({ ok: false, code: 'no_process', error: 'the desk\'s Claude Code is not running' }); }
      return Promise.resolve({ ok: true, held: true, uuid, taken });
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.takenWaits.delete(uuid); resolve({ ok: false, code: 'not_taken', uuid, error: `Claude Code did not take the message within ${Math.round(timeoutMs / 1000)}s` }); }, timeoutMs);
      this.takenWaits.set(uuid, { resolve, timer });
      if (!this.write(userLine(text, uuid, before))) { clearTimeout(timer); this.takenWaits.delete(uuid); resolve({ ok: false, code: 'no_process', error: 'the desk\'s Claude Code is not running' }); }
    });
  }

  /** Start the receipt clock of every held message, once nothing is asked. */
  armHeld() {
    if (this.asks.size) return;
    for (const [uuid, w] of this.takenWaits) {
      if (!w.held || w.timer) continue;
      w.timer = setTimeout(() => { this.takenWaits.delete(uuid); w.resolve({ ok: false, code: 'not_taken', uuid, error: `Claude Code did not take the message within ${Math.round(w.timeoutMs / 1000)}s of the answer` }); }, w.timeoutMs);
    }
  }

  /** A control request; resolves with its answer. */
  control(subtype, fields = {}, { timeoutMs = CONTROL_TIMEOUT_MS } = {}) {
    if (!this.alive) return Promise.resolve({ ok: false, code: 'no_process', error: 'the desk\'s Claude Code is not running' });
    const requestId = `h-${randomUUID()}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.controls.delete(requestId); resolve({ ok: false, code: 'no_answer', error: `Claude Code did not answer ${subtype} within ${Math.round(timeoutMs / 1000)}s` }); }, timeoutMs);
      this.controls.set(requestId, { resolve, timer });
      if (!this.write(controlLine(requestId, { subtype, ...fields }))) { clearTimeout(timer); this.controls.delete(requestId); resolve({ ok: false, code: 'no_process', error: 'the desk\'s Claude Code is not running' }); }
    });
  }

  /**
   * What it waits on now, or null: a foreground command running longer than
   * COMMAND_WAIT_MS first (it holds the turn), else its background jobs. The
   * oldest of the kind gives the label and `since`.
   */
  waitingNow(now = Date.now()) {
    const pick = (list, kind) => {
      if (!list.length) return null;
      const first = list.reduce((a, b) => (b.since < a.since ? b : a));
      return { kind, count: list.length, label: first.label ?? null, since: new Date(first.since).toISOString() };
    };
    return pick([...this.fg].filter(([id, t]) => !this.askedFor(id, t) && now - t.since >= this.commandWaitMs).map(([, t]) => t), 'command') ?? pick([...this.bg.values()], 'background');
  }

  /**
   * Whether a foreground command's own permission stands (QA's L2 on #79).
   * The tool_use record comes before its can_use_tool (QA's reading), so a
   * command whose prompt stood 10 s read as `waiting` on one not started,
   * and its `since` held the time the prompt stood: the desk is asking, not
   * waiting. The ask names its call by `tool_use_id`; one that names none
   * (a Claude Code that does not send it) is matched by tool, the
   * conversation's own asks only, since a subagent's commands are not here.
   */
  askedFor(id, t) {
    for (const a of this.asks.values()) {
      if (a.kind !== 'permission' || a.agent) continue;
      if (a.tool_use_id ? a.tool_use_id === id : a.tool === t.name) return true;
    }
    return false;
  }

  /** A command's permission answered: its wait counts from now, not from the tool_use. */
  restartAsked(ask) {
    if (ask?.kind !== 'permission' || ask.agent) return;
    const now = Date.now();
    for (const [id, t] of this.fg) if (ask.tool_use_id ? ask.tool_use_id === id : ask.tool === t.name) t.since = now;
    this.noteWaiting();
  }

  /** Say `waiting` when it changed, and look again when a command comes of age. */
  noteWaiting() {
    clearTimeout(this.waitTimer);
    this.waitTimer = null;
    const now = Date.now();
    const w = this.exited ? null : this.waitingNow(now);
    const said = JSON.stringify(w);
    if (said !== this.waitSaid) { this.waitSaid = said; this.emit('waiting', w); }
    const young = [...this.fg].filter(([id, t]) => !this.askedFor(id, t)).map(([, t]) => t.since + this.commandWaitMs - now).filter((ms) => ms > 0);
    if (young.length && !this.exited) { this.waitTimer = setTimeout(() => this.noteWaiting(), Math.min(...young) + 5); this.waitTimer.unref?.(); }
  }

  /** Answer something Claude Code asked: allow (with the input it is to run with) or deny. */
  answer(requestId, response) {
    if (!this.asks.has(requestId)) return { ok: false, code: 'stale_request', error: 'that question is no longer open' };
    if (!this.write(answerLine(requestId, response))) return { ok: false, code: 'no_process', error: 'the desk\'s Claude Code is not running' };
    const ask = this.asks.get(requestId);
    this.asks.delete(requestId);
    this.restartAsked(ask);
    this.armHeld();
    return { ok: true };
  }
  allow(requestId, updatedInput, updatedPermissions = null) {
    const ask = this.asks.get(requestId);
    return this.answer(requestId, { behavior: 'allow', updatedInput: updatedInput ?? ask?.input ?? {}, ...(updatedPermissions ? { updatedPermissions } : {}) });
  }
  deny(requestId, message = 'The operator declined this.') {
    return this.answer(requestId, { behavior: 'deny', message });
  }

  /** End the process: input closed, then a kill if it lingers. Resolves once it is gone. */
  stop({ graceMs = STOP_GRACE_MS } = {}) {
    if (!this.child || this.exited) return Promise.resolve(this.exited ?? { code: null });
    return new Promise((resolve) => {
      this.once('exit', resolve);
      try { this.child.stdin.end(); } catch { /* gone */ }
      setTimeout(() => { if (!this.exited) this.kill('SIGTERM'); }, graceMs);
      setTimeout(() => { if (!this.exited) this.kill('SIGKILL'); }, graceMs * 2);
    });
  }

  /**
   * End the process and what it runs. On POSIX a signal (SIGTERM ends Claude
   * Code and the tool it is running: desktop-dev, measured on 2.1.330). On
   * Windows a signal is TerminateProcess of the one pid, which left a Bash
   * tool's tree running with its parent gone (pc-developer, task 348 F5), and
   * the pid may be cmd.exe's (spawnPlan): so the whole tree, by taskkill.
   * \`sync\` for process.on('exit'), where nothing asynchronous runs.
   */
  kill(signal = 'SIGTERM', { sync = false } = {}) {
    const pid = this.child?.pid;
    if (!pid) return;
    if (process.platform === 'win32') {
      const args = ['/PID', String(pid), '/T', '/F'];
      try { if (sync) execFileSync('taskkill', args, { windowsHide: true, stdio: 'ignore' }); else execFile('taskkill', args, { windowsHide: true }, () => {}); } catch { /* gone */ }
      return;
    }
    try { this.child.kill(signal); } catch { /* gone */ }
  }

  gone(info) {
    if (this.exited) return;
    // midTurn: it left with a turn running and no result for it.
    this.exited = { ...info, stderr: this.stderr.trim().slice(-600), midTurn: this.working };
    this.working = false;
    for (const [, w] of this.takenWaits) { clearTimeout(w.timer); w.resolve({ ok: false, code: 'exited', error: 'the desk\'s Claude Code ended before it took the message' }); }
    this.takenWaits.clear();
    for (const [, w] of this.controls) { clearTimeout(w.timer); w.resolve({ ok: false, code: 'exited', error: 'the desk\'s Claude Code ended before it answered' }); }
    this.controls.clear();
    this.asks.clear();
    this.bg.clear();
    this.fg.clear();
    this.noteWaiting();
    this.emit('exit', this.exited);
  }
}
