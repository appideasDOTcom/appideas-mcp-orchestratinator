/**
 * What host/agent.js says about a foreground command whose own permission
 * stands, on a real Claude Code (0.17.7's L2, measured 0.19.11): the order of
 * the command's tool_use and its can_use_tool, whether the ask carries the
 * tool_use_id, and the `waiting` the Agent says while the ask stands and
 * after a late answer. ask-probe.mjs reads the records alone; this runs them
 * through the host's own Agent, so its reading is what is printed.
 *
 *   . scripts/node-floor.sh && node .claude/skills/measure-a-real-window/command-wait-probe.mjs [answerAfterMs=15000] [commandWaitMs=5000]
 *
 * Measured on 2.1.349 (haiku): tool_use at 1083 ms, can_use_tool at 1102 ms
 * with the same tool_use_id; no `waiting` while it stood (waitingNow null at
 * the answer), `waiting: command` 5.0 s after the answer, since = the answer.
 * The command is `sleep 20 && touch …`: a `sleep && echo` is let through
 * unasked, even in default mode. It costs one real turn, in a scratch folder
 * under $TMPDIR, in Claude Code's `default` mode so the command asks.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const [after = '15000', waitMs = '5000'] = process.argv.slice(2);
const repo = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const { Agent } = await import(join(repo, 'host/agent.js'));
const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'command-wait-probe-'));
const env = { ...process.env };
for (const k of Object.keys(env)) if (k.startsWith('ORCH_')) delete env[k];
const a = new Agent({ cwd: dir, env, model: 'haiku', permissionMode: 'default', commandWaitMs: Number(waitMs) });
const t0 = Date.now();
const at = () => String(Date.now() - t0).padStart(6);
const log = (...x) => console.log(at(), ...x.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))));
console.log('dir', dir, 'answer after', after, 'commandWaitMs', waitMs);
a.on('record', (r) => {
  if (r.type === 'assistant') log('record assistant', (r.message?.content ?? []).map((b) => (b.type === 'tool_use' ? `tool_use:${b.name}#${b.id}` : b.type)));
  else if (r.type === 'control_request') log('record control_request', r.request?.subtype, { tool: r.request?.tool_name, tool_use_id: r.request?.tool_use_id ?? null });
  else if (r.type === 'user') log('record user', (Array.isArray(r.message?.content) ? r.message.content : []).map((b) => `${b.type}${b.tool_use_id ? `#${b.tool_use_id}` : ''}`));
  else if (r.type === 'result') log('record result', r.subtype);
});
a.on('permission', (m) => {
  log('event permission', { tool: m.tool, tool_use_id: m.tool_use_id ?? null, request_id: m.request_id });
  log('  fg at the ask', [...a.fg.keys()], 'askedFor', [...a.fg].map(([id, t]) => a.askedFor(id, t)));
  setTimeout(() => { log('ANSWER allow', m.request_id, '| waitingNow before', a.waitingNow()); log('  answer', a.allow(m.request_id)); }, Number(after));
});
a.on('waiting', (w) => log('event waiting', w));
a.on('result', () => { log('event result'); setTimeout(() => a.child?.stdin?.end(), 1000); });
a.on('exit', (e) => { log('exit', e?.code ?? null); process.exit(0); });
a.start();
log('send', await a.send('Use the Bash tool to run exactly this command, and nothing else: sleep 20 && touch command-wait-probe.txt'));
setTimeout(() => { log('TIMEOUT'); a.child?.kill(); process.exit(1); }, 150000);
