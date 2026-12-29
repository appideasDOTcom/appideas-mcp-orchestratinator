/*
 * A scripted stand-in Claude Code for demo recordings (marketing task #601,
 * approved by costmo 2026-12-18). The desktop app or a host runs it in place
 * of `claude`; every desk then plays the words a script gives it, so footage
 * of the real app can be shot from made-up data with no model and no
 * private work on screen.
 *
 * Why not the suites' stand-in (STAND_IN_SRC in test/host.mjs): that one
 * answers "ECHO:<words>" and fails the host's protocol check, and both show
 * on screen (brand-qa, board 14195). This one passes the check, answers the
 * CLI's subcommands the app and host run at once, and writes the
 * transcript records the floor reads (tool runs, mid-turn messages) in the
 * shapes real Claude Code writes them. It speaks the same stream-JSON as the
 * suites' stand-in and as host/agent.js reads it (measured on 2.1.330,
 * docs/stream-json-spike.md); when Claude Code's protocol moves and the
 * host follows, this file follows too.
 *
 * The script: demo.json beside this file, or DEMO_AGENT_SCRIPT. A file
 * beside it, because the host gives its Claude Codes a person's environment,
 * not its own (host/claude.js windowEnv), so a variable set for the app may
 * never arrive. The format is in README.md.
 *
 * What it writes, as Claude Code does, under ~/.claude of the HOME it runs
 * in, or CLAUDE_CONFIG_DIR when that is set (so run it under a scratch HOME
 * or config directory, never the operator's): its roster
 * entry (sessions/<pid>.json) while it runs, each conversation's transcript
 * (projects/<slug>/<session>.jsonl), the local-scope MCP entries the host
 * adds (~/.claude.json), and two files of its own: demo-agent-state.json
 * (which scripted turn each desk is on, so a quit and reopen carries on
 * rather than starting over) and demo-agent-plugins.json (what `claude
 * plugin install` was asked for, so `plugin list --json` reads it back).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const argv = process.argv.slice(2);
const HOME = os.homedir();
// CLAUDE_CONFIG_DIR, as Claude Code reads it: its whole directory (roster,
// transcripts) and the .claude.json local scope lives in. The desktop app
// sets it for a profile of its own and points the host there too
// (host-launch.ts: ORCH_CLAUDE_HOME; host/identity.js reads .claude.json
// from it), so a stand-in that ignored it bound no desk (desktop-dev-2,
// board 14295).
const CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR || null;
const CLAUDE_HOME = CONFIG_DIR || path.join(HOME, '.claude');
const CLAUDE_JSON = path.join(CONFIG_DIR || HOME, '.claude.json');
const SESSIONS = path.join(CLAUDE_HOME, 'sessions');
const SCRIPT_FILE = process.env.DEMO_AGENT_SCRIPT || path.join(__dirname, 'demo.json');
const STATE_FILE = path.join(CLAUDE_HOME, 'demo-agent-state.json');
const PLUGINS_FILE = path.join(CLAUDE_HOME, 'demo-agent-plugins.json');

const readJson = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = `${f}.${process.pid}`; fs.writeFileSync(t, JSON.stringify(v, null, 2)); fs.renameSync(t, f); };
const SCRIPT = readJson(SCRIPT_FILE, {});
const VERSION = String(SCRIPT.claude_version || '2.1.330');
const MODEL = String(SCRIPT.model || 'claude-opus-5-5');

/* ---------- the CLI's subcommands, answered at once ---------- */

if (argv[0] === '--version' || argv[0] === '-v') { process.stdout.write(`${VERSION} (Claude Code)\n`); process.exit(0); }

if (argv[0] === 'agents') {
  const rows = [];
  try { for (const n of fs.readdirSync(SESSIONS)) { const d = readJson(path.join(SESSIONS, n), null); if (d) rows.push(d); } } catch { /* none */ }
  process.stdout.write(JSON.stringify(rows));
  process.exit(0);
}

// A background session is never made here, so there is none to stop.
if (argv[0] === 'stop') { process.stdout.write(`Stopped ${argv[1] ?? ''}\n`); process.exit(0); }

if (argv[0] === 'auth') {
  if (argv[1] === 'status') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }) + '\n'); process.exit(0); }
  process.exit(0);
}

// `claude plugin …`, as the desktop app runs it at each start (equip.ts):
// list --json reads back what install was asked for, everything else ends
// well at once. A plugin entry with no folder and no version is one the app
// reads as its own (pluginState).
if (argv[0] === 'plugin') {
  const installed = readJson(PLUGINS_FILE, []);
  if (argv[1] === 'list') { process.stdout.write(JSON.stringify(installed.map((id) => ({ id, enabled: true, errors: [] }))) + '\n'); process.exit(0); }
  if (argv[1] === 'install' && argv[2]) { if (!installed.includes(argv[2])) writeJson(PLUGINS_FILE, [...installed, argv[2]]); process.stdout.write(`✔ Successfully installed plugin: ${argv[2]}\n`); process.exit(0); }
  if (argv[1] === 'uninstall' && argv[2]) { writeJson(PLUGINS_FILE, installed.filter((x) => x !== argv[2])); process.exit(0); }
  if (argv[1] === 'update') { process.stdout.write(`Plugin "${argv[2] ?? ''}" is already at the latest version.\n`); process.exit(0); }
  process.exit(0);
}

// `claude mcp add/remove -s local`, as the real CLI does it (measured
// 2026-09-08/09, and filed under the folder's git repository root since
// 2.1.337): the host binds each desk this way and reads the file back.
if (argv[0] === 'mcp') {
  const CFG = CLAUDE_JSON;
  const j = readJson(CFG, {});
  const a = argv.slice(1);
  const sub = a[0];
  const rest = a.slice(1).filter((x, i, arr) => x !== '-s' && arr[i - 1] !== '-s');
  const scopeKey = (start) => { for (let at = start; at !== path.dirname(at); at = path.dirname(at)) if (fs.existsSync(path.join(at, '.git'))) return at; return start; };
  j.projects = j.projects || {};
  const dir = scopeKey(process.cwd());
  const p = (j.projects[dir] = j.projects[dir] || {});
  p.mcpServers = p.mcpServers || {};
  const done = () => { fs.mkdirSync(path.dirname(CFG), { recursive: true }); fs.writeFileSync(CFG, JSON.stringify(j, null, 2)); process.stdout.write(`File modified: ${CFG} [project: ${dir}]\n`); process.exit(0); };
  if (sub === 'add') {
    const t = rest.indexOf('--transport');
    const transport = t >= 0 ? rest[t + 1] : 'stdio';
    const positional = rest.filter((x, i, arr) => !x.startsWith('-') && arr[i - 1] !== '--transport' && arr[i - 1] !== '-H');
    const [name, url] = positional;
    const headers = {};
    rest.forEach((x, i) => { if (x === '-H') { const [k, ...v] = rest[i + 1].split(':'); headers[k.trim()] = v.join(':').trim(); } });
    if (p.mcpServers[name]) { process.stderr.write(`MCP server ${name} already exists in local config\n`); process.exit(1); }
    p.mcpServers[name] = { type: transport, url, headers };
    done();
  }
  if (sub === 'remove') {
    const name = rest[0];
    if (!p.mcpServers[name]) { process.stderr.write(`No MCP server named "${name}" in local scope\n`); process.exit(1); }
    delete p.mcpServers[name];
    done();
  }
  if (sub === 'list') { for (const [name, s] of Object.entries(p.mcpServers)) process.stdout.write(`${name}: ${s.url ?? ''} (${s.type ?? 'stdio'}) - ✓ Connected\n`); process.exit(0); }
  process.exit(0);
}

if (!argv.includes('-p') && !argv.includes('--print')) process.exit(0);

/* ---------- a desk's Claude Code ---------- */

const CWD = process.cwd();
const DESK = path.basename(CWD);
const desk = (SCRIPT.desks && SCRIPT.desks[DESK]) || {};
const projectDir = path.join(CLAUDE_HOME, 'projects', CWD.replace(/[^A-Za-z0-9]/g, '-'));
const transcriptOf = (id) => path.join(projectDir, `${id}.jsonl`);
const flagAt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };

// The conversation a desk with history starts in: one id for the desk, so a
// desk started fresh still lands in the conversation its history is in.
const seededId = () => {
  const h = crypto.createHash('sha256').update(`demo-agent:${CWD}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
let session = flagAt('--resume') || (Array.isArray(desk.history) && desk.history.length ? seededId() : crypto.randomUUID());
let mode = flagAt('--permission-mode') || 'default';
const modelName = (m) => (/^claude-/.test(m) ? m : `claude-${m}-5-5`);
let model = flagAt('--model') ? modelName(flagAt('--model')) : MODEL;
const mcpServers = (() => { const f = flagAt('--mcp-config'); const j = f ? readJson(f, null) : null; return Object.keys((j && j.mcpServers) || {}); })();

/* The desk's board, as Claude Code finds its MCP servers: the --mcp-config
 * file, else the folder's local-scope entry in ~/.claude.json (under its git
 * repository root when it is in one), else the folder's .mcp.json. The
 * first server with a URL is the board. */
const binding = (() => {
  const pick = (servers) => { const s = Object.values(servers || {}).find((x) => x && x.url); return s ? { url: s.url, headers: s.headers || {} } : null; };
  const f = flagAt('--mcp-config');
  if (f) { const b = pick((readJson(f, {}) || {}).mcpServers); if (b) return b; }
  const key = ((start) => { for (let at = start; at !== path.dirname(at); at = path.dirname(at)) if (fs.existsSync(path.join(at, '.git'))) return at; return start; })(CWD);
  const cfg = readJson(CLAUDE_JSON, {});
  return pick(cfg.projects && cfg.projects[key] && cfg.projects[key].mcpServers) || pick((readJson(path.join(CWD, '.mcp.json'), {}) || {}).mcpServers);
})();

/* A small streamable-HTTP MCP client for the board: initialize once, then
 * tools/call. The board answers a POST as JSON or as one SSE event; both
 * are read. Every desk calls whoami when its first message comes, as an
 * agent checks its wiring, so the board has it as an agent that has called a
 * tool (the floor's desk menu and the board view read that); the script's
 * own board steps are the visible ones. */
let mcpSession = null;
let rpcId = 0;
const mcpPost = async (body) => {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...binding.headers };
  if (mcpSession) headers['mcp-session-id'] = mcpSession;
  const res = await fetch(binding.url, { method: 'POST', headers, body: JSON.stringify(body) });
  const sid = res.headers.get('mcp-session-id');
  if (sid) mcpSession = sid;
  const text = await res.text();
  if (!text.trim()) return null;
  if (/^\s*[{[]/.test(text)) return JSON.parse(text);
  const data = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean);
  return data.length ? JSON.parse(data[data.length - 1]) : null;
};
let mcpReady = null;
const mcpConnect = () => (mcpReady ??= (async () => {
  if (!binding) throw new Error('this folder names no board');
  await mcpPost({ jsonrpc: '2.0', id: ++rpcId, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: VERSION } } });
  await mcpPost({ jsonrpc: '2.0', method: 'notifications/initialized' });
})());
const boardCall = async (tool, args) => {
  await mcpConnect();
  const r = await mcpPost({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name: tool, arguments: args || {} } });
  if (r && r.error) throw new Error(r.error.message || JSON.stringify(r.error));
  return ((r && r.result && r.result.content) || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
};
/* Held open for as long as the process runs, as Claude Code holds its MCP
 * connection: the board counts an agent "connected" only while a session of
 * it is live, and one with no stream open is swept after its idle time
 * (src/server.js sweepIdleSessions). With calls alone, a working team read
 * "12 agents · 0 connected" on the board view (social-media, board 14334). */
const holdStream = async () => {
  if (!binding) return;
  try {
    await mcpConnect();
    const res = await fetch(binding.url, { method: 'GET', headers: { accept: 'text/event-stream', ...binding.headers, 'mcp-session-id': mcpSession } });
    const reader = res.body && res.body.getReader();
    if (reader) for (;;) { const { done } = await reader.read(); if (done) break; }
  } catch (err) { process.stderr.write(`demo-agent: the board's stream ended (${err.message})\n`); }
};
holdStream();
let greeted = false;
const greet = () => { if (greeted || !binding) return; greeted = true; boardCall('whoami', {}).catch((err) => process.stderr.write(`demo-agent: the board did not answer whoami (${err.message})\n`)); };

const ROSTER = path.join(SESSIONS, `${process.pid}.json`);
const announce = () => { fs.mkdirSync(SESSIONS, { recursive: true }); fs.writeFileSync(ROSTER, JSON.stringify({ pid: process.pid, sessionId: session, cwd: CWD, kind: 'interactive', startedAt: Date.now(), version: VERSION })); };
announce();
process.on('exit', () => { try { fs.rmSync(ROSTER, { force: true }); } catch { /* gone */ } });
for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, () => process.exit(0));

/* The transcript, in the shapes the floor reads (readTranscript in
 * host/claude.js): user and assistant records, tool_use blocks and their
 * tool_result, and a mid-turn message as a queued_command attachment
 * (Claude Code writes no user record for one). */
let parent = null;
const record = (o, at = null) => {
  fs.mkdirSync(projectDir, { recursive: true });
  const uuid = crypto.randomUUID();
  const line = { parentUuid: parent, isSidechain: false, userType: 'external', cwd: CWD, sessionId: session, version: VERSION, uuid, timestamp: at || new Date().toISOString(), ...o };
  fs.appendFileSync(transcriptOf(session), JSON.stringify(line) + '\n');
  parent = uuid;
};
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, Number(ms) || 0)));
let toolN = 0;
const toolId = () => `toolu_demo${process.pid}${++toolN}`;
const userText = (text, at) => record({ type: 'user', message: { role: 'user', content: text } }, at);
const assistantBlocks = (content, at) => {
  const message = { id: `msg_demo${process.pid}${++toolN}`, type: 'message', role: 'assistant', model, content, stop_reason: null, usage: { input_tokens: 0, output_tokens: 0 } };
  record({ type: 'assistant', message }, at);
  out({ type: 'assistant', message, session_id: session, parent_tool_use_id: null });
};
const toolResult = (id, output, at, isError = false) => {
  const message = { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: String(output ?? ''), is_error: isError }] };
  record({ type: 'user', message }, at);
  out({ type: 'user', message, session_id: session, parent_tool_use_id: null });
};

/* A step's tool input: the one field each tool is drawn by (the floor reads
 * command, file_path, path, pattern, description, prompt, url). */
const toolInput = (s) => {
  const input = {};
  for (const k of ['command', 'file_path', 'path', 'pattern', 'description', 'prompt', 'url', 'old_string', 'new_string', 'content', 'query']) if (s[k] !== undefined) input[k] = s[k];
  if (s.input && typeof s.input === 'object') Object.assign(input, s.input);
  return input;
};

/* History: written once into the conversation a desk starts in, before its
 * first turn, so the chat and History read as days of work. */
if (Array.isArray(desk.history) && desk.history.length && !fs.existsSync(transcriptOf(session))) {
  /* "-2d 09:05" is two days ago at 09:05 local time; "-3h", "-45m" and
   * "-1d" count back from now; anything else is read as a date. Relative,
   * so a recording made months later still shows recent work. */
  const when = (s) => {
    const m = /^\s*-(\d+)([dhm])(?:\s+(\d{1,2}):(\d{2}))?\s*$/.exec(String(s ?? ''));
    if (!m) { const d = s ? new Date(s) : new Date(); return Number.isNaN(d.getTime()) ? new Date() : d; }
    const d = new Date(Date.now() - Number(m[1]) * { d: 86400000, h: 3600000, m: 60000 }[m[2]]);
    if (m[3] !== undefined) d.setHours(Number(m[3]), Number(m[4]), 0, 0);
    return d;
  };
  for (const h of desk.history) {
    const at = when(h.at);
    let t = at.getTime();
    const next = (ms = 4000) => new Date((t += ms)).toISOString();
    if (h.you) userText(String(h.you), at.toISOString());
    for (const s of h.tools ?? []) {
      const id = toolId();
      const content = [{ type: 'tool_use', id, name: s.tool || 'Bash', input: toolInput(s) }];
      record({ type: 'assistant', message: { id: `msg_h${toolN}`, type: 'message', role: 'assistant', model, content } }, next());
      record({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: String(s.output ?? '') }] } }, next(Number(s.ms) || 6000));
    }
    for (const line of [].concat(h.say ?? [])) record({ type: 'assistant', message: { id: `msg_h${++toolN}`, type: 'message', role: 'assistant', model, content: [{ type: 'text', text: String(line) }] } }, next());
    if (h.reply) record({ type: 'assistant', message: { id: `msg_h${++toolN}`, type: 'message', role: 'assistant', model, content: [{ type: 'text', text: String(h.reply) }] } }, next());
  }
}

/* Which scripted turn comes next, kept across processes (a quit and reopen
 * carries on; it does not play turn one again). */
const state = () => readJson(STATE_FILE, {});
const used = () => new Set((state()[CWD] || {}).used || []);
const markUsed = (i) => { const s = state(); const d = s[CWD] || { used: [] }; d.used = [...new Set([...(d.used || []), i])]; s[CWD] = d; writeJson(STATE_FILE, s); };
const pickTurn = (text) => {
  const turns = Array.isArray(desk.turns) ? desk.turns : [];
  const u = used();
  const low = String(text).toLowerCase();
  let i = turns.findIndex((t, k) => !u.has(k) && t.when && low.includes(String(t.when).toLowerCase()));
  if (i < 0) i = turns.findIndex((t, k) => !u.has(k) && !t.when);
  if (i < 0) return null;
  markUsed(i);
  return turns[i];
};
// "fallback": [] is a desk that says nothing to a message no turn matches
// (a meeting room's lines reach every desk in it); no fallback at all is
// "On it.".
let fallbackN = 0;
const fallback = () => { if (Array.isArray(desk.fallback) && !desk.fallback.length) return ''; const f = [].concat(desk.fallback ?? []); return f.length ? String(f[fallbackN++ % f.length]) : 'On it.'; };
const paceOf = (text) => Math.min(4000, Math.max(600, 400 + 25 * String(text).length));

/* ---------- the stream ---------- */

let inTurn = false;
let asks = 0;
const waits = new Map();         // request id -> resolve
let held = [];                   // messages written while something is asked
let folded = [];                 // messages taken into the running turn
let stopTurn = null;             // an interrupt ends the running turn through this
const lc = (uuid, s) => out({ type: 'command_lifecycle', command_uuid: uuid, state: s });
const turnUuids = [];
const init = () => out({ type: 'system', subtype: 'init', session_id: session, cwd: CWD, model, permissionMode: mode, claude_code_version: VERSION, tools: [], mcp_servers: mcpServers.map((name) => ({ name, status: 'connected' })) });
const result = (text, ok = true, subtype = 'success') => {
  inTurn = false;
  out({ type: 'result', subtype, is_error: !ok, result: text, session_id: session, duration_ms: 0, num_turns: 1, total_cost_usd: 0 });
  for (const u of turnUuids.splice(0)) lc(u, ok ? 'completed' : 'cancelled');
};
const ask = (request) => new Promise((res) => { const id = `cu-${++asks}`; waits.set(id, res); out({ type: 'control_request', request_id: id, request }); });
// Waits, or ends early on an interrupt (true when interrupted).
const pause = (ms) => new Promise((res) => { const t = setTimeout(() => { stopTurn = null; res(false); }, Math.max(0, Number(ms) || 0)); stopTurn = () => { clearTimeout(t); stopTurn = null; res(true); }; });
const take = (uuid, text, notes = []) => {
  lc(uuid, 'started');
  turnUuids.push(uuid);
  out({ type: 'user', uuid, isReplay: true, message: { role: 'user', content: text }, session_id: session });
  record({ type: 'attachment', attachment: { type: 'queued_command', prompt: [...notes, { type: 'text', text }] } });
  folded.push(text);
};
const say = (text) => { if (String(text).trim()) assistantBlocks([{ type: 'text', text: String(text) }]); };
const interrupted = () => { userText('[Request interrupted by user]'); result('', false, 'error_during_execution'); };

/* The host's protocol check (host/canary.js) speaks to whatever `claude` it
 * is given, so its messages are answered here as Claude Code answers them:
 * each check's own words, never a script's. */
async function probeTurn(text) {
  const exact = /^Reply with exactly: (.*)$/s.exec(text);
  if (exact) { say(exact[1].trim()); return result(exact[1].trim()); }
  if (/500-word story/.test(text)) { if (await pause(2600)) return interrupted(); const s = 'The harbour woke before the town did. '.repeat(30); say(s); return result(s); }
  if (/1500-word story/.test(text)) { if (await pause(60000)) return interrupted(); const s = 'The keeper climbed. '.repeat(200); say(s); return result(s); }
  if (/touch probe-made\.txt/.test(text)) {
    const id = toolId();
    const input = { command: 'touch probe-made.txt && sleep 5 && echo PROBE-BASH', description: 'Touch a file and echo' };
    assistantBlocks([{ type: 'tool_use', id, name: 'Bash', input }]);
    const a = await ask({ subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input, tool_use_id: id, description: 'Touch a file', permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'touch:*' }], behavior: 'allow', destination: 'localSettings' }] });
    if (a.cancelled) return interrupted();
    if (a.behavior !== 'allow') { toolResult(id, a.message || 'denied', null, true); return result('The command was declined.'); }
    if (await pause(6000)) return interrupted();
    toolResult(id, 'PROBE-BASH');
    const words = `PROBE-BASH${folded.some((t) => /PROBE-MID/.test(t)) ? ' PROBE-MID' : ''}`;
    say(words);
    return result(words);
  }
  if (/touch probe-denied\.txt/.test(text)) {
    const id = toolId();
    const input = { command: 'touch probe-denied.txt' };
    assistantBlocks([{ type: 'tool_use', id, name: 'Bash', input }]);
    const a = await ask({ subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input, tool_use_id: id, description: 'Touch a file', permission_suggestions: [] });
    if (a.cancelled) return interrupted();
    if (a.behavior === 'allow') { fs.writeFileSync(path.join(CWD, 'probe-denied.txt'), ''); toolResult(id, ''); return result('Done.'); }
    toolResult(id, a.message || 'denied', null, true);
    say('The command was declined.');
    return result('The command was declined.');
  }
  if (/AskUserQuestion/.test(text) && /Pick a colour/.test(text)) {
    const input = { questions: [{ question: 'Pick a colour', header: 'Colour', multiSelect: false, options: [{ label: 'Red', description: '' }, { label: 'Blue', description: '' }] }, { question: 'Pick a day', header: 'Day', multiSelect: false, options: [{ label: 'Monday', description: '' }, { label: 'Friday', description: '' }] }] };
    const a = await ask({ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', display_name: 'AskUserQuestion', input });
    if (a.cancelled) return interrupted();
    const words = Object.values((a.updatedInput && a.updatedInput.answers) || {}).join(', ');
    say(words);
    return result(words);
  }
  return null;
}

/* One scripted turn: its steps, then its reply. */
async function scriptedTurn(turn) {
  const answers = {};
  for (const s of turn.steps ?? []) {
    if (s.say !== undefined) {
      if (await pause(s.ms ?? paceOf(s.say))) return interrupted();
      say(s.say);
    } else if (s.wait !== undefined) {
      if (await pause(s.wait)) return interrupted();
    } else if (s.tool) {
      const id = toolId();
      assistantBlocks([{ type: 'tool_use', id, name: s.tool, input: toolInput(s) }]);
      if (await pause(s.ms ?? 1500)) { toolResult(id, 'Interrupted', null, true); return interrupted(); }
      toolResult(id, s.output ?? '');
    } else if (s.permit) {
      const pm = s.permit;
      const id = toolId();
      const tool = pm.tool || 'Bash';
      const input = toolInput(pm);
      assistantBlocks([{ type: 'tool_use', id, name: tool, input }]);
      const rule = pm.rule || (input.command ? `${String(input.command).split(/\s+/).slice(0, 2).join(' ')}:*` : null);
      const a = await ask({ subtype: 'can_use_tool', tool_name: tool, display_name: tool, input, tool_use_id: id, description: pm.description || '', permission_suggestions: rule ? [{ type: 'addRules', rules: [{ toolName: tool, ruleContent: rule }], behavior: 'allow', destination: 'localSettings' }] : [] });
      if (a.cancelled) return interrupted();
      if (a.behavior !== 'allow') {
        toolResult(id, a.message || "The user doesn't want to proceed with this tool use.", null, true);
        const words = String(s.denied ?? 'Understood, I won\'t do that.');
        say(words);
        return result(words);
      }
      if (await pause(pm.ms ?? 1500)) { toolResult(id, 'Interrupted', null, true); return interrupted(); }
      toolResult(id, pm.output ?? '');
    } else if (s.board) {
      // A call to the board's own tools, as an agent makes it: drawn on the
      // floor as the tool line Claude Code would write, and made for real, so
      // the message, task or file is on the board. send_file's file is
      // written into the folder first when the step gives its words.
      const tool = String(s.board);
      const args = { ...(s.args || {}) };
      if (tool === 'send_file' && args.path && s.content !== undefined) { const f = path.resolve(CWD, args.path); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, String(s.content)); }
      if ((tool === 'complete_task' || tool === 'claim_task') && args.id === undefined && args.title) { args.id = await taskIdByTitle(String(args.title)); delete args.title; }
      const id = toolId();
      assistantBlocks([{ type: 'tool_use', id, name: `mcp__orchestratinator__${tool}`, input: args }]);
      if (await pause(s.ms ?? 700)) { toolResult(id, 'Interrupted', null, true); return interrupted(); }
      try { toolResult(id, await boardCall(tool, args)); } catch (err) { toolResult(id, `Error: ${err.message}`, null, true); process.stderr.write(`demo-agent: ${tool} failed (${err.message})\n`); }
    } else if (s.ask) {
      const questions = [].concat(s.ask).map((q) => ({ question: String(q.question), header: String(q.header || 'Question').slice(0, 12), multiSelect: !!q.multiSelect, options: (q.options || []).map((o) => (typeof o === 'string' ? { label: o, description: '' } : { label: String(o.label), description: String(o.description || '') })) }));
      const id = toolId();
      assistantBlocks([{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions } }]);
      const a = await ask({ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', display_name: 'AskUserQuestion', input: { questions }, tool_use_id: id });
      if (a.cancelled) return interrupted();
      if (a.behavior !== 'allow') { toolResult(id, a.message || 'The user declined to answer.', null, true); const words = String(s.denied ?? 'No problem, I\'ll leave it as it is.'); say(words); return result(words); }
      const got = (a.updatedInput && a.updatedInput.answers) || {};
      for (const q of questions) answers[q.header] = got[q.question] ?? '';
      toolResult(id, `User has answered your questions: ${questions.map((q) => `"${q.question}"="${got[q.question] ?? ''}"`).join(', ')}.`);
    }
  }
  const fill = (t) => String(t).replace(/\{([^{}]+)\}/g, (m, k) => (k === 'answers' ? Object.values(answers).join(', ') : answers[k] !== undefined ? answers[k] : m));
  let words = fill(turn.reply ?? '');
  if (folded.length && turn.mid) words = `${words}${words ? '\n\n' : ''}${fill(turn.mid)}`;
  if (words) { if (await pause(turn.ms ?? paceOf(words))) return interrupted(); say(words); }
  return result(words);
}

async function runTurn(text, notes = []) {
  folded = [];
  // A command is one line, a name Claude Code has, then a space or the end.
  // Anything else that begins with "/" is the person's words, as on a real
  // Claude Code (2.1.358, OR-227): a path, or a name it does not know.
  const named = /^\/([A-Za-z][\w:-]*)(?:\s|$)/.exec(text.includes('\n') ? '' : text);
  const slash = named && ['clear', 'compact', 'context', 'cost', 'exit', 'help', 'login', 'logout', 'mcp', 'resume', 'review', 'status', 'usage'].includes(named[1].toLowerCase()) ? named : null;
  if (slash && slash[1] === 'cost') return result('Total cost: $0.00');
  if (slash && slash[1] === 'compact') {
    out({ type: 'system', subtype: 'status', status: 'compacting', session_id: session });
    await sleep(300);
    record({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', level: 'info', compactMetadata: { trigger: 'manual', preTokens: 48000, postTokens: 6200, durationMs: 300 } });
    out({ type: 'system', subtype: 'status', status: null, compact_result: 'success', session_id: session });
    out({ type: 'system', subtype: 'compact_boundary', session_id: session });
    return result('');
  }
  if (slash && slash[1] === 'clear') {
    out({ type: 'conversation_reset', new_conversation_id: crypto.randomUUID(), trigger: 'clear' });
    session = crypto.randomUUID();
    parent = null;
    announce();
    init();
    return result('');
  }
  if (slash) return result('');
  userText(notes.length ? [...notes, { type: 'text', text }] : text);
  // The board's own notices (<meeting-room>, <meeting-lead>, …: a room's
  // enter note and each lead change, roomNoticeText in src/floor.js) say
  // they need no reply, and a desk that played its fallback to each would
  // fill a meeting with "On it." (board 14224). Silent, and no turn is used.
  if (/^\s*<([A-Za-z][\w-]*)>[\s\S]*<\/\1>\s*$/.test(text)) return result('');
  if ((await probeTurn(text)) !== null) return;
  const turn = pickTurn(text);
  if (turn) return scriptedTurn(turn);
  const words = fallback();
  if (!words) return result('');
  if (await pause(paceOf(words))) return interrupted();
  say(words);
  return result(words);
}

/* A task named by its title, for a complete_task or claim_task step: the
 * id is the board's, so a script cannot know it ahead. */
async function taskIdByTitle(title) {
  try {
    const listing = JSON.parse(await boardCall('list_tasks', {}));
    // The newest one not done: a board a recording ran on before can hold a
    // finished task of the same title.
    const t = (listing.tasks || []).filter((x) => x.title === title && x.status !== 'done').sort((x, y) => y.id - x.id)[0];
    return t ? t.id : -1;
  } catch { return -1; }
}

let closing = false;
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  let r;
  try { r = JSON.parse(line); } catch { return; }
  if (r.type === 'control_response') {
    const id = r.response && r.response.request_id;
    const w = waits.get(id);
    if (!w) return;
    waits.delete(id);
    // Answered: what was held while it was asked is taken now.
    if (!waits.size) for (const h of held.splice(0)) take(h.uuid, h.text, h.notes);
    w((r.response && r.response.response) || {});
    return;
  }
  if (r.type === 'control_request') {
    const q = r.request || {};
    const ok = (response) => out({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response } });
    if (q.subtype === 'interrupt') {
      ok({ still_queued: [] });
      for (const [id, res] of [...waits]) { waits.delete(id); out({ type: 'control_cancel_request', request_id: id }); res({ cancelled: true }); }
      if (stopTurn) stopTurn();
      return;
    }
    if (q.subtype === 'set_model') { model = modelName(q.model); ok({ model }); return; }
    if (q.subtype === 'set_permission_mode') { mode = q.mode; ok({ mode }); out({ type: 'system', subtype: 'status', status: null, permissionMode: mode, session_id: session }); return; }
    if (q.subtype === 'get_settings') { ok({ effective: {}, sources: [], applied: { model, effort: 'medium' } }); return; }
    if (q.subtype === 'side_question') { const m = /Reply with exactly: (.*)$/s.exec(String(q.question || '')); ok({ response: m ? m[1].trim() : fallback(), synthetic: false }); return; }
    if (q.subtype === 'generate_session_title') { ok({ title: String(q.description || '').trim().split('\n')[0].slice(0, 60) || 'Untitled' }); return; }
    if (q.subtype === 'mcp_reconnect' && !mcpServers.includes(q.serverName)) { out({ type: 'control_response', response: { subtype: 'error', request_id: r.request_id, error: `Server not found: ${q.serverName}` } }); return; }
    ok({});
    return;
  }
  if (r.type !== 'user') return;
  const content = r.message && r.message.content;
  // The board's notes in front of a message come as blocks of their own, the
  // words last (OR-222, userLine in host/agent.js): the words are what is
  // answered, and the record keeps the blocks, as Claude Code's does.
  const blocks = Array.isArray(content) ? content.filter((b) => b && b.type === 'text') : [];
  const text = typeof content === 'string' ? content : blocks.length ? blocks[blocks.length - 1].text : '';
  const notes = blocks.slice(0, -1);
  lc(r.uuid, 'queued');
  if (waits.size) { held.push({ uuid: r.uuid, text, notes }); return; }
  if (inTurn) { take(r.uuid, text, notes); return; }
  inTurn = true;
  greet();
  lc(r.uuid, 'started');
  turnUuids.push(r.uuid);
  init();
  out({ type: 'user', uuid: r.uuid, isReplay: true, message: { role: 'user', content: text }, session_id: session });
  runTurn(text, notes).catch((err) => { process.stderr.write(`demo-agent: ${err.stack || err}\n`); result(String(err.message || err), false, 'error_during_execution'); }).finally(() => { if (closing && !inTurn) process.exit(0); });
});
// Input closed is a stop (host/agent.js stop()): a turn running finishes and
// the process leaves; one waiting on an answer that can no longer come leaves at once.
process.stdin.on('end', () => { closing = true; if (waits.size || !inTurn) process.exit(0); });
