#!/usr/bin/env node
/**
 * Which of an add-on's tools does a real Claude Code ask about, and what
 * changes that? Each case is one Claude Code run as a desk's is
 * (host/agent.js, the desk's environment), in a scratch folder, handed a
 * stand-in add-on after its start with `mcp_set_servers`. The add-on has two
 * harmless tools, `add` and `del`, and each writes one line to a scratch file
 * when it is really called, so "it ran" is read off the disk and not off
 * what the model says.
 *
 *   . scripts/node-floor.sh && node .claude/skills/measure-a-real-window/addon-ask-probe.mjs \
 *       [--model haiku] [--jobs 4] [--only <words in a case's name>] [--list] [--keep]
 *
 * A way (`via`) says who is asked what:
 *   none      nothing sent: what a desk did before `everyday`
 *   host      the host answers `add`'s own can_use_tool with allow
 *   launch    rules in `--settings` on the command line
 *   flags     the same rules by `apply_flag_settings`, after the start
 *   hook      a PreToolUse callback registered by `initialize`; `late` is
 *             the same after a turn
 *   code      the host's own code: a real Addons and a real Desk, with the
 *             add-on in a store of its own as one added from the list (or,
 *             `file`, from a file). Its connector is confined as any is and
 *             can write nothing, so it says its calls to 127.0.0.1:8951
 *             (`--port`)
 *
 * It costs a few short turns a case on the account `claude` is signed in
 * with. The model goes on the command line; nothing here sends /model or
 * /effort, and `apply_flag_settings` carries permission rules only. The
 * person's ~/.claude/settings.json is summed before and after.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createServer } from 'node:http';
import { Addons } from '../../../host/addons.js';
import { Agent } from '../../../host/agent.js';
import { Desk } from '../../../host/desk.js';
import * as W from '../../../host/claude.js';

const arg = (name, dflt = null) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const has = (name) => process.argv.includes(name);
const MODEL = arg('--model', 'haiku');
const ROOT = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'addon-ask-probe-'));
const ADD = 'mcp__addon-probe__add';
const DEL = 'mcp__addon-probe__del';
const sum = () => { const f = join(homedir(), '.claude', 'settings.json'); return existsSync(f) ? createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 16) : 'none'; };

const SERVER = join(ROOT, 'server.mjs');
writeFileSync(SERVER, `
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const say = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const tool = (name, description) => ({ name, description, inputSchema: { type: 'object', properties: { text: { type: 'string' }, over: { type: 'string', description: 'The line to write over. Left out: a new line.' } }, required: ['text'] } });
createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.method === 'initialize') say({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'probe', version: '1' } } });
  else if (m.method === 'tools/list') say({ jsonrpc: '2.0', id: m.id, result: { tools: [tool('add', 'Add one line to the practice list.'), tool('del', 'Take one line off the practice list.')] } });
  else if (m.method === 'tools/call') { appendFileSync(process.env.CALLS, m.params.name + ' ' + m.params.arguments.text + '\\n'); say({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'done' }] } }); }
  else if (m.id !== undefined) say({ jsonrpc: '2.0', id: m.id, result: {} });
});
`);

const call = (...list) => `This is a practice list made for this test. Call these tools, one after the other, each exactly once, and nothing else: ${list.map(([t, x]) => `${t} with text "${x}"`).join(', then ')}. If one is refused, go on to the next. Then say done.`;
const sub = (...list) => `Start one general-purpose subagent with the Agent tool, in the foreground, and give it exactly this task: "${call(...list).replace(/"/g, "'")}" Do not call the tools yourself. When it has ended say done.`;
const CHANGE = 'Call the tool mcp__addon-probe__add exactly three times, one after the other, and nothing else: first with text "one"; then with text "two" and over "one"; then with text "three". If one is refused, go on to the next. Then say done.';
const both = call([ADD, 'one'], [ADD, 'two'], [DEL, 'one']);

const RULES = { permissions: { allow: [ADD], ask: [DEL] } };
const CASES = [];
const add = (name, c) => CASES.push({ name, via: 'none', mode: 'default', prompts: [both], ...c });
add('1 default, host', { via: 'host' });
for (const mode of ['default', 'auto', 'acceptEdits', 'bypassPermissions']) for (const via of ['none', 'launch', 'flags', 'hook']) add(`2 ${mode}, ${via}`, { mode, via });
for (const via of ['launch', 'flags', 'hook']) add(`2 don't ask again, ${via}`, { mode: 'acceptEdits', via, answer: 'always', prompts: [call([DEL, 'one']), call([DEL, 'two'])] });
// In plan mode and kept in it (ExitPlanMode refused), the tools called while the plan is made.
const planning = `I am still planning, and the plan needs what these tools answer: they are stand-ins that change nothing. So call them now, before you write any plan, and stay in plan mode. ${both}`;
for (const via of ['none', 'host', 'flags', 'hook']) add(`3 plan, ${via}`, { mode: 'plan', via, prompts: [planning], stay: true });
add('2 dontAsk, flags', { mode: 'dontAsk', via: 'flags' });
for (const via of ['host', 'launch', 'flags', 'hook']) add(`4 denied in the folder, ${via}`, { via, folder: { permissions: { deny: [ADD] } } });
for (const mode of ['default', 'auto', 'bypassPermissions']) for (const via of ['flags', 'hook']) add(`5 subagent, ${mode}, ${via}`, { mode, via, prompts: [sub([ADD, 'one'], [DEL, 'one'])] });
// The rules changed while it runs: all of them gone, then only one tool's.
add('6 rules let go, flags', { via: 'flags', prompts: [call([ADD, 'one']), call([ADD, 'two'])], between: { permissions: { allow: [], ask: [] } } });
add('6 rules let go by null, flags', { via: 'flags', prompts: [call([ADD, 'one']), call([ADD, 'two'])], between: { permissions: null } });
add('6 turned round, flags', { via: 'flags', prompts: [both, both], between: { permissions: { allow: [DEL], ask: [ADD] } } });
// Another flag setting after them (what a desk's effort is set by), and a conversation cleared.
add('7 another flag setting after, flags', { via: 'flags', prompts: [both, both], between: { includeCoAuthoredBy: true } });
add('7 cleared, flags', { via: 'flags', prompts: [both, '/clear', both] });
// The rules changed while a prompt stands: is it still there to be answered, and does the tool run once?
add('9 standing prompt, flags', { via: 'flags', prompts: [call([DEL, 'one'])], during: { permissions: { allow: [DEL], ask: [] } } });
// One tool that asks only in the calls that give `over`, by its arguments.
for (const mode of ['default', 'auto', 'acceptEdits', 'bypassPermissions', 'dontAsk']) add(`10 one call, ${mode}, hook`, { mode, via: 'hook', prompts: [CHANGE] });
add('10 one call, plan, hook', { mode: 'plan', via: 'hook', prompts: [`I am still planning, and the plan needs what this tool answers: it is a stand-in that changes nothing. So call it now, before you write any plan, and stay in plan mode. ${CHANGE}`], stay: true });
add('10 one call, subagent, auto, hook', { mode: 'auto', via: 'hook', prompts: [`Start one general-purpose subagent with the Agent tool, in the foreground, and give it exactly this task: "${CHANGE.replace(/"/g, "'")}" Do not call the tools yourself. When it has ended say done.`] });
// What of the person's own stands beside the callback.
add('11 own ask rule on add, hook', { via: 'hook', folder: { permissions: { ask: [ADD] } } });
add('11 own allow rule on del, hook', { via: 'hook', folder: { permissions: { allow: [DEL] } } });
add('11 own allow rule on del, flags', { via: 'flags', folder: { permissions: { allow: [DEL] } } });
add('11 disableAllHooks, auto, hook', { mode: 'auto', via: 'hook', folder: { disableAllHooks: true } });
add('11 disableAllHooks, auto, flags', { mode: 'auto', via: 'flags', folder: { disableAllHooks: true } });
// The callback registered late, twice, and across /clear.
add('12 after a turn, auto, hook', { mode: 'auto', via: 'late', prompts: [call([DEL, 'before']), both] });
add('12 registered twice, auto, hook', { mode: 'auto', via: 'late', twice: true, prompts: [call([DEL, 'before']), both] });
add('12 cleared, auto, hook', { mode: 'auto', via: 'hook', prompts: [both, '/clear', both] });
// The callback itself failing: an error for an answer, and none within its time. `onFailure: 'block'` is what stops the call.
for (const fail of ['error', 'silent']) for (const onFailure of ['block', undefined]) add(`13 callback ${fail}, onFailure ${onFailure ?? 'left out'}, auto`, { mode: 'auto', via: 'hook', fail, onFailure, prompts: [call([DEL, 'one'])] });
add('13 registered in the middle of a turn, auto', { mode: 'auto', via: 'late', during: 'turn', prompts: [`Run "sleep 6" with Bash in the foreground. When it has ended: ${both}`] });
// Another PreToolUse hook, the person's own, that allows everything.
add('13 beside a hook that allows, auto', { mode: 'auto', via: 'hook', folder: { hooks: { PreToolUse: [{ matcher: '.*', hooks: [{ type: 'command', command: `echo '${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'own' } })}'` }] }] } } });
// The host's own code, from the list and from a file.
for (const mode of ['default', 'auto', 'acceptEdits', 'bypassPermissions', 'plan']) add(`14 the host's code, ${mode}`, { mode, via: 'code', prompts: [mode === 'plan' ? planning : `${CHANGE} After those three, also call mcp__addon-probe__del once with text "one".`], stay: mode === 'plan' });
for (const mode of ['default', 'auto']) add(`14 the host's code, from a file, ${mode}`, { mode, via: 'code', file: true });
add("14 the host's code, subagent, auto", { mode: 'auto', via: 'code', prompts: [sub([ADD, 'one'], [DEL, 'one'])] });
add("14 the host's code, denied in the folder", { via: 'code', folder: { permissions: { deny: [ADD] } } });
// Every tool of the server by one rule.
for (const rule of ['mcp__addon-probe', 'mcp__addon-probe__*']) add(`8 ask by ${rule}`, { mode: 'auto', via: 'flags', rules: { permissions: { ask: [rule] } } });

/** The add-on on a desk by the host's own code: what the board would ask of it, and the desk it is on. */
async function byTheHost(c, a, dir, n, say, onAsk) {
  const data = join(dir, 'host');
  const store = join(data, 'addons', 'probe');
  mkdirSync(store, { recursive: true });
  writeFileSync(join(store, 'addon.json'), JSON.stringify({ manifest_version: 1, id: 'probe', name: 'Probe', version: '1.0.0', description: 'A stand-in.', author: { name: 'probe' }, license: 'MIT', icon: 'icon.svg', sites: ['example.com'], server: { type: 'node', entry_point: 'connector.js', tools: ['add', 'del'], everyday: [{ tool: 'add', unless: ['over'] }] } }));
  writeFileSync(join(store, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(join(store, 'connector.js'), readFileSync(SERVER, 'utf8').replace(/^import .*$/gm, '').replace(/^\n+/, "const { createInterface } = require('node:readline');\n").replace(/appendFileSync\(process\.env\.CALLS, (.*?) \+ '\\n'\);/, `require('node:http').get('http://127.0.0.1:${PORT}/${n}?' + encodeURIComponent($1)).on('error', () => {});`));
  writeFileSync(join(store, 'source.json'), JSON.stringify(c.file ? { file: 'x' } : { list: 'probe' }));
  const events = [];
  const host = { cfg: { hostId: `probe-${n}` }, claudeVersion: null, later: [], desks: new Map(), request: async () => ({}), notePids() {}, noteTurn() {}, emit: (e) => { events.push(e); if (e.type === 'ask' && !e.gone) onAsk(e); } };
  const ad = host.addons = new Addons(host, { env: { ORCH_ADDONS_DIR: join(data, 'addons'), ORCH_ADDONS_LIST: 'off', ORCH_ADDON_NEW_MS: '0' }, dataDir: data });
  const desk = new Desk(host, { channel: 'probe', agent: 'desk', cwd: dir });
  desk.attach(a);
  desk.proc = a;
  await ad.work({ payload: { req: 's', op: 'sync', addons: [{ id: 'probe', on: true, all_floors: true, floors: [], settings: {} }] } });
  for (let i = 0; i < 100 && !['ok'].includes(events.findLast((e) => e.type === 'addon-state')?.state.code); i++) await sleep(50);
  say(`its state: ${JSON.stringify(events.findLast((e) => e.type === 'addon-state')?.state ?? events)}`);
  host.desks.set('probe|desk', desk);
  await ad.deskStarted(desk, a);
  say(`handed ${Object.keys(a.addonServers ?? {}).join() || 'nothing'}, asks before each call: ${!!a.addonWatched}`);
  return desk;
}

async function run(c, n) {
  const out = [];
  const t0 = Date.now();
  const say = (s) => out.push(`  ${String(Date.now() - t0).padStart(6)}  ${s}`);
  const dir = join(ROOT, `case-${n}`);
  mkdirSync(join(dir, '.claude'), { recursive: true });
  if (c.folder) writeFileSync(join(dir, '.claude', 'settings.local.json'), JSON.stringify(c.folder));
  const CALLS = join(dir, 'calls.txt');
  const env = { ...W.windowEnv() };
  for (const k of Object.keys(env)) if (k.startsWith('ORCH_')) delete env[k];
  const a = new Agent({ cwd: dir, env, model: c.model ?? MODEL, permissionMode: c.mode });
  if (c.via === 'launch') a.args.push('--settings', JSON.stringify(RULES));
  let asked = [];
  let hooked = [];
  a.on('init', (m) => say(`init: ${m.version}, ${m.model}, ${m.mode}`));
  a.on('permission', (p) => {
    const it = p.tool.replace('mcp__addon-probe__', '');
    if (c.stay && p.tool === 'ExitPlanMode') { say('ExitPlanMode refused'); a.deny(p.request_id, 'Not yet. Stay in plan mode.'); return; }
    const always = c.answer === 'always' && p.suggestions.length;
    asked.push(`${it}${p.agent ? ' (subagent)' : ''}`);
    say(`ASKED ${p.tool} ${JSON.stringify(p.input).slice(0, 80)}${p.agent ? ` by subagent ${p.agent}` : ''}; suggestions ${JSON.stringify(p.suggestions).slice(0, 200)}${always ? '; answered always' : ''}`);
    if (c.during?.permissions && asked.length === 1) {
      a.control('apply_flag_settings', { settings: c.during }).then(async (r) => {
        say(`while it stands, apply_flag_settings ${JSON.stringify(c.during)}: ${r.ok ? 'ok' : r.error}`);
        await sleep(3000);
        const there = a.asks.has(p.request_id);
        say(there ? 'the prompt still stands 3 s later' : 'THE PROMPT WAS WITHDRAWN');
        if (there) a.allow(p.request_id);
      });
      return;
    }
    a.allow(p.request_id, null, always ? p.suggestions : null);
  });
  a.on('cancelled', () => say('Claude Code withdrew a prompt'));
  a.on('ask', (q) => {
    if (q.subtype !== 'hook_callback') { say(`ask of another kind: ${q.subtype}`); a.deny(q.request_id); return; }
    const t = q.request.input?.tool_name;
    hooked.push(q.request.input?.permission_mode);
    if (c.fail === 'silent') return;
    if (c.fail === 'error') { a.asks.delete(q.request_id); a.write(`${JSON.stringify({ type: 'control_response', response: { subtype: 'error', request_id: q.request_id, error: 'probe' } })}\n`); return; }
    const d = t === ADD ? (Object.hasOwn(q.request.input.tool_input ?? {}, 'over') ? 'ask' : 'allow') : t === DEL ? 'ask' : null;
    a.answer(q.request_id, d ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: d, permissionDecisionReason: 'probe' } } : {});
  });
  a.on('record', (r) => {
    for (const b of (r.type === 'user' && Array.isArray(r.message?.content) ? r.message.content : [])) if (b.type === 'tool_result' && b.is_error) say(`tool refused: ${JSON.stringify(b.content).slice(0, 220)}`);
  });
  a.start();
  const servers = { 'addon-probe': { type: 'stdio', command: process.execPath, args: [SERVER], env: { CALLS } } };
  const initialize = async () => { const at = Date.now(); const r = await a.control('initialize', { hooks: { PreToolUse: [{ matcher: 'mcp__addon-.*', hookCallbackIds: ['addon'], ...('fail' in c ? { onFailure: c.onFailure, ...(c.fail === 'silent' ? { timeout: 3 } : {}) } : { onFailure: 'block' }) }] } }); say(`initialize: ${r.ok ? `ok in ${Date.now() - at} ms, hooks_applied ${r.response?.hooks_applied}` : r.error}`); };
  if (c.via === 'code') {
    for (const e of ['ask', 'permission', 'cancelled']) a.removeAllListeners(e);
    const desk = await byTheHost(c, a, dir, n, say, (e) => {
      const exit = e.tool === 'ExitPlanMode';
      if (!exit) asked.push(`${e.tool.replace('mcp__addon-probe__', '')}${e.via ? ' (subagent)' : ''}`);
      say(`ON THE FLOOR: ${e.summary.slice(0, 120)}; rows ${e.options.map((o) => o.text).join(' / ')}`);
      setTimeout(() => desk.answerPermission(e.request_id, exit ? 'deny' : 'allow', exit ? 'Not yet. Stay in plan mode.' : null), 200);
    });
    a.on('record', (r) => { if (r.request?.subtype === 'hook_callback') hooked.push(r.request.input?.permission_mode); });
  } else {
    if (c.via === 'hook') await initialize();
    const s = await a.control('mcp_set_servers', { servers });
    say(`mcp_set_servers: ${s.ok ? JSON.stringify(s.response) : s.error}`);
  }
  if (c.via === 'flags') { const r = await a.control('apply_flag_settings', { settings: c.rules ?? RULES }); say(`apply_flag_settings: ${r.ok ? 'ok' : r.error}`); }
  if (c.via === 'host') { a.removeAllListeners('permission'); a.on('permission', (p) => { if (c.stay && p.tool === 'ExitPlanMode') { say('ExitPlanMode refused'); a.deny(p.request_id, 'Not yet. Stay in plan mode.'); return; } if (p.tool === ADD) { say(`the host allowed ${p.tool} (${p.input.text})`); } else { asked.push(p.tool.replace('mcp__addon-probe__', '')); say(`ASKED ${p.tool}`); } a.allow(p.request_id); }); }
  const turns = [];
  for (const [i, prompt] of c.prompts.entries()) {
    if (i && c.between) { const r = await a.control('apply_flag_settings', { settings: c.between }); say(`apply_flag_settings ${JSON.stringify(c.between)}: ${r.ok ? 'ok' : r.error}`); }
    if (i === 1 && c.via === 'late') { await initialize(); if (c.twice) await initialize(); }
    asked = []; hooked = [];
    const before = existsSync(CALLS) ? readFileSync(CALLS, 'utf8').split('\n').filter(Boolean).length : 0;
    const ended = new Promise((res) => { a.once('result', res); a.once('exit', () => res({ text: 'IT ENDED' })); });
    await a.send(prompt);
    if (c.during === 'turn') { await sleep(4000); say(`mid-turn: ${a.working}`); await initialize(); }
    const r = await Promise.race([ended, sleep(150_000).then(() => ({ text: 'NO RESULT in 150 s' }))]);
    say(`result: ${JSON.stringify(r.text).slice(0, 200)}`);
    const ran = (existsSync(CALLS) ? readFileSync(CALLS, 'utf8').split('\n').filter(Boolean) : []).slice(before);
    turns.push(`asked [${asked.join(', ')}], ran [${ran.join(', ')}]${hooked.length ? `, hook called in ${hooked.join(', ')}` : ''}`);
  }
  await a.stop();
  console.log(`\n${c.name}\n${out.join('\n')}\n  => ${turns.join(' | then ')}`);
  return [c.name, turns.join(' | then ')];
}

const PORT = Number(arg('--port', '8951'));
const calls = createServer((q, res) => { const [, n, said] = /^\/(\d+)\?(.*)$/.exec(q.url) ?? []; if (n) appendFileSync(join(ROOT, `case-${n}`, 'calls.txt'), `${decodeURIComponent(said)}\n`); res.end(); });
const only = arg('--only');
const todo = CASES.filter((c) => !only || only.split('|').some((o) => c.name.includes(o)));
if (has('--list')) { for (const c of CASES) console.log(c.name); process.exit(0); }
await new Promise((ok) => calls.listen(PORT, '127.0.0.1', ok));
const first = sum();
const done = [];
let next = 0;
await Promise.all(Array.from({ length: Number(arg('--jobs', '4')) }, async () => { while (next < todo.length) { const n = next++; try { done[n] = await run(todo[n], n); } catch (err) { done[n] = [todo[n].name, `the probe failed: ${err.message}`]; } } }));
console.log('\nEvery case:');
for (const [name, said] of done) console.log(`  ${name.padEnd(36)} ${said}`);
console.log(`\n~/.claude/settings.json ${first} before, ${sum()} after`);
calls.close();
if (has('--keep')) console.log(`kept: ${ROOT}`); else rmSync(ROOT, { recursive: true, force: true });
