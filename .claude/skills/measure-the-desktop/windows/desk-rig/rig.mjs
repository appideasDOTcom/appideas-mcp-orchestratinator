// A room's notice in front of a desk's message, a host killed outright, a quit,
// titles, a subagent's hand-back. Real board, real host, and the host suite's
// own stand-in run through a real claude.exe (open-in-claude/rec.cs, built each
// time with the csc.exe every Windows has). No window, no real agent.
//   node rig.mjs <core with node_modules> <port> <tag>
// It writes rig-<tag> in the folder it is started from: a scratch one.
// core-windows, 2026-12-29 (OR-205). About a minute.
import { execFileSync, spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path'; import { setTimeout as sleep } from 'node:timers/promises';
const [coreIn, port, tag] = process.argv.slice(2); const core = resolve(coreIn); const HERE = resolve('.');
const B = `http://localhost:${port}`; const KEY = 'tree3-key'; const CH = 'tree3';
const F0 = join(HERE, `rig-${tag}`); rmSync(F0, { recursive: true, force: true }); mkdirSync(F0); const F = realpathSync.native(F0);
const HOME = join(F, 'home'); const CH_HOME = join(HOME, '.claude'); const BIN = join(F, 'bin'); const PIDS = join(F, 'pids'); const ROOT = join(F, 'desks');
for (const d of [join(CH_HOME, 'sessions'), BIN, PIDS, ROOT]) mkdirSync(d, { recursive: true });
execFileSync(join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['-nologo', `-out:${join(BIN, 'claude.exe')}`, process.env.RIG_REC ?? fileURLToPath(new URL('../open-in-claude/rec.cs', import.meta.url))], { stdio: 'inherit', windowsHide: true });
// The suite's stand-in, its roster file under the pid of the claude.exe the host holds.
const src = readFileSync(join(core, 'test', 'host.mjs'), 'utf8'); const from = src.indexOf('const STAND_IN_SRC = String.raw`') + 'const STAND_IN_SRC = String.raw`'.length;
const text = new Function('FIX', 'return String.raw`' + src.slice(from, src.indexOf('\n`;', from)) + '\n`;')(F).replaceAll('process.pid', 'process.ppid').replace("kind: 'interactive', startedAt", "kind: 'interactive', entrypoint: 'sdk-cli', startedAt");
writeFileSync(join(F, 'claude.cjs'), text); writeFileSync(join(F, 'title.flag'), '');
for (const k of ['one', 'two']) { mkdirSync(join(ROOT, k)); writeFileSync(join(ROOT, k, '.mcp.json'), JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${B}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': k, 'X-Orchestratinator-Key': KEY } } } })); }
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|WT_|NODE_OPTIONS$|PATH$|HOME$|USERPROFILE$|SHELL$|MSYS|MINGW)/i.test(k)));
const PATH = `${BIN};${(process.env.PATH ?? process.env.Path).split(';').filter((d) => d && !['claude.exe', 'claude.cmd', 'claude.ps1', 'claude'].some((f) => existsSync(join(d, f)))).join(';')}`;
let reds = 0; const row = (ok, what, more) => { if (!ok) reds++; console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || more === undefined ? '' : `  (${typeof more === 'string' ? more : JSON.stringify(more)})`}`); };
const until = async (fn, ms) => { const stop = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > stop) return null; await sleep(100); } };
const start = (args, env) => { const p = spawn(process.execPath, args, { cwd: core, env: { ...clean, PATH, USERPROFILE: HOME, HOME, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }); p.log = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { p.log += d; }); return p; };
const json = async (path, body) => (await fetch(`${B}${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: body && JSON.stringify(body) })).json();
const desk = async (a) => (await json('/api/floor')).channels.find((c) => c.channel === CH)?.desks.find((d) => d.agent === a);
const rows = async (a) => ((await json(`/api/floor/turns?channel=${CH}&agent=${a}`)).rows ?? []).sort((x, y) => x.id - y.id);
const chat = (agent, t) => json('/api/floor/chat', { channel: CH, agent, text: t });
const said = async (a, t) => { await chat(a, t); return until(async () => (await rows(a)).find((r) => r.role === 'assistant' && r.text === `ECHO:${t}`), 20000); };
const stdin = () => (existsSync(join(F, 'stdin.log')) ? readFileSync(join(F, 'stdin.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const count = async (a, t) => (await rows(a)).filter((r) => r.text === t).length;
const pidRows = () => readdirSync(PIDS).flatMap((f) => { try { const j = JSON.parse(readFileSync(join(PIDS, f), 'utf8')); return [{ f, j }]; } catch { return []; } });
const board = start(['src/server.js'], { PORT: port, DB_PATH: join(F, 'board.db'), ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'enforce', ORCH_UPLOAD_DIR: join(F, 'staged'), ORCH_ADDONS_LIST: 'off' });
const hosts = [];
const startHost = () => { const h = start(['host/index.js'], { ORCH_URL: B, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: ROOT, ORCH_HOST_ID: 'tree3-pc', ORCH_HOST_NAME: 'Tree 3 PC', ORCH_CLAUDE_HOME: CH_HOME, ORCH_HOST_CONFIG: join(F, 'host.json'),
  ORCH_HOST_SEATS: join(F, 'seats'), ORCH_HANDED_FILE: join(F, 'handed.json'), ORCH_HOST_UPLOADS: join(F, 'uploads'), ORCH_DESK_PIDS_DIR: PIDS, ORCH_CANARY: 'off', ORCH_ADDONS_LIST: 'off', ORCH_HOST_WATCH_MS: '300', RIG_NODE: process.execPath, RIG_CJS: join(F, 'claude.cjs') }); hosts.push(h); return h; };
const kill = async (h) => { const gone = new Promise((r) => h.once('exit', r)); h.kill('SIGKILL'); await gone; };
const live = async (a) => until(async () => (await desk(a))?.hosted?.live, 25000);
const file = (a, sid) => join(CH_HOME, 'projects', join(ROOT, a).replace(/[^A-Za-z0-9]/g, '-'), `${sid}.jsonl`);
const say = (f, t, sub) => { const o = { type: 'assistant', uuid: `rig-${t}`, timestamp: new Date().toISOString(), ...(sub ? { isSidechain: true, agentId: sub } : {}), message: { role: 'assistant', content: [{ type: 'text', text: t }] } }; let to = f; if (sub) { const d = join(f.replace(/\.jsonl$/, ''), 'subagents'); mkdirSync(d, { recursive: true }); writeFileSync(join(d, `agent-${sub}.meta.json`), JSON.stringify({ agentType: 'Explore', description: 'A helper' })); to = join(d, `agent-${sub}.jsonl`); } appendFileSync(to, `${JSON.stringify(o)}\n`); };
const handback = (f, t, sub) => { const d = join(f.replace(/\.jsonl$/, ''), 'subagents'); appendFileSync(join(d, `agent-${sub}.jsonl`), JSON.stringify({ type: 'assistant', uuid: 'hb-' + t, isSidechain: true, agentId: sub, timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu-' + t, name: 'SubagentHandback', input: { message: t } }] } }) + '\n');
  appendFileSync(f, JSON.stringify({ type: 'attachment', uuid: 'q-' + t, isSidechain: false, isMeta: true, timestamp: new Date().toISOString(), attachment: { type: 'queued_command', isMeta: true, commandMode: 'prompt', prompt: `<agent-message from="${sub}">\n[Subagent hand-back] The report follows:\n  ${t}\n</agent-message>`, origin: { kind: 'peer', from: sub, senderTaskId: sub, handback: true, handbackReportText: t } } }) + '\n'); };
const holding = async (a, t) => (await rows(a)).filter((r) => `${r.text ?? ''}${r.tool_name ?? ''}${JSON.stringify(r.tool_input ?? '')}`.includes(t)).map((r) => `${r.role}:${r.via ?? ''}:${r.text || r.tool_name}`);
try {
  if (!await until(() => fetch(`${B}/health`).then((r) => r.ok), 15000)) throw new Error(`board: ${board.log}`);
  let h = startHost();
  row(await live('one') && await live('two'), 'the fixture: two desks are live', h.log.slice(-800));
  row(await said('one', 'Plan the first thing') && await said('two', 'Second desk words'), 'the fixture: each desk answers', h.log.slice(-800));
  row(existsSync(join(BIN, 'record.jsonl')), 'the fixture: the host runs the stand-in claude.exe');

  console.log('\na room notice in front of a desk\'s message');
  const m0 = (await rows('one')).at(-1).id; const W = 'Rideword plans under a room note';
  const room = (await json('/api/floor/meeting', { channel: CH, agents: ['one'], hold: true })).room?.id;
  row(!!room, 'the fixture: the desk is in a meeting room');
  row(await said('one', W), 'the desk answers the words', (await rows('one')).slice(-3).map((r) => `${r.role}:${r.text}`));
  const sent = stdin().filter((x) => x.type === 'user' && x.text === W).at(-1);
  row(sent?.before?.length === 1 && /^<meeting-room>/.test(sent.before[0]), 'the notice went in as a block of its own, in front of the words', stdin().filter((x) => x.type === 'user').at(-1));
  const after = (await rows('one')).filter((r) => r.id > m0);
  row(JSON.stringify(after.filter((r) => r.role === 'user').map((r) => r.text)) === JSON.stringify([W]), 'the person\'s turn is their words only', after.filter((r) => r.role === 'user').map((r) => r.text));
  row(!after.some((r) => /<meeting-room>/.test(r.text ?? '')), 'and no row the floor serves holds the notice');
  const db = new (createRequire(join(core, 'package.json'))('better-sqlite3'))(join(F, 'board.db'), { readonly: true });
  const filed = db.prepare("SELECT role, tool_name FROM turns WHERE channel = ? AND agent = 'one' AND id > ? AND text LIKE '%<meeting-room>%'").all(CH, m0); db.close();
  row(JSON.stringify(filed) === JSON.stringify([{ role: 'context', tool_name: 'meeting-room' }]), 'the notice is filed once, as the agents-only line', filed);
  await json('/api/floor/meeting/end', { id: room, final: true });
  const m1 = (await rows('one')).at(-1).id;
  row(await said('one', 'Back on the floor now') && (await rows('one')).filter((r) => r.id > m1 && r.role === 'user').map((r) => r.text).join('|') === 'Back on the floor now', 'after End meeting the next message is the person\'s words only too', (await rows('one')).filter((r) => r.id > m1).map((r) => `${r.role}:${r.text}`));
  console.log('\na message that never arrived, sent again');
  const befores = (t) => stdin().filter((x) => x.type === 'user' && x.text === t).map((x) => (x.before ?? []).map((b) => (/You are now in a meeting room/.test(b) ? 'enter' : /back on the floor/.test(b) ? 'leave' : 'other')).join('+') || 'none');
  const errors = async (a, from) => (await rows(a)).filter((r) => r.id > from && r.role === 'error').map((r) => r.text);
  const claudeOf = (a) => pidRows().flatMap(({ j }) => j).find((r) => r.agent === a)?.pid;
  const r2 = (await json('/api/floor/meeting', { channel: CH, agents: ['one', 'two'], hold: true })).room?.id;
  row(await said('two', 'in the room') && JSON.stringify(befores('in the room')) === '["enter"]', 'the fixture: a desk is told of the room by its message', befores('in the room'));
  await json('/api/floor/meeting/end', { id: r2, final: true });
  const p2 = claudeOf('two'); writeFileSync(join(F, 'die-at-start.flag'), '');
  spawn('taskkill', ['/PID', String(p2), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });   // the desk's own stand-in, started by this rig
  row(await until(async () => { try { process.kill(p2, 0); return false; } catch { return true; } }, 8000), 'the fixture: its Claude Code has ended');
  await sleep(1500); const e0 = (await rows('two')).at(-1).id; await chat('two', 'said to one that will not start');
  row(await until(async () => (await errors('two', e0)).length > 0, 25000), 'the fixture: the message is said as not delivered'); console.log('    ' + JSON.stringify(await errors('two', e0)).slice(0, 300));
  row(befores('said to one that will not start').length === 0, 'the fixture: it never reached a Claude Code'); rmSync(join(F, 'die-at-start.flag'));
  row(await said('two', 'said again'), 'the words sent again arrive', (await rows('two')).slice(-4).map((r) => r.role + ':' + r.text));
  row(JSON.stringify(befores('said again')) === '["leave"]', 'with the note the lost message carried', befores('said again'));
  row(await said('two', 'and one more') && JSON.stringify(befores('and one more')) === '["none"]', 'and the one after it carries none', befores('and one more'));
  const r3 = (await json('/api/floor/meeting', { channel: CH, agents: ['one', 'two'], hold: true })).room?.id;
  const up = await fetch(B + '/api/floor/upload?name=gone.txt&type=text%2Fplain', { method: 'POST', headers: { 'content-type': 'text/plain', 'x-orchestratinator-key': KEY }, body: 'X' }).then((r) => r.json());
  mkdirSync(join(F, 'uploads'), { recursive: true }); writeFileSync(join(F, 'uploads', up.id), 'in the way'); const n0 = stdin().filter((x) => x.type === 'user').length, e1 = (await rows('two')).at(-1).id;
  await json('/api/floor/chat', { channel: CH, agent: 'two', text: 'with a file', files: [up.id] });
  row(await until(async () => (await errors('two', e1)).some((t) => /nothing was typed/.test(t)), 15000), 'the fixture: a message whose file does not arrive is refused', await errors('two', e1)); await sleep(1500);
  row(stdin().filter((x) => x.type === 'user').length === n0, 'and its note does not go alone', stdin().filter((x) => x.type === 'user').slice(n0));
  row(await said('two', 'without the file') && JSON.stringify(befores('without the file')) === '["enter"]', 'the next message carries it', befores('without the file'));
  await json('/api/floor/meeting/end', { id: r3, final: true }); await said('two', 'back again');
  const seenBy = (await rows('two')).filter((r) => /<meeting-room>/.test(r.text ?? '')); const mine = (await rows('two')).filter((r) => r.role === 'user').map((r) => r.text);
  row(seenBy.length === 0 && ['in the room', 'said again', 'without the file', 'back again'].every((t) => mine.includes(t)), 'every turn of the person\'s is their words only, and no row the floor serves holds a notice', [seenBy.length, mine]);

  const titles = () => { try { return JSON.parse(readFileSync(join(F, 'titles.json'), 'utf8')).sessions ?? {}; } catch { return {}; } };
  const sid = (await desk('one')).hosted.session_id; const sid2 = (await desk('two')).hosted.session_id;
  row(await until(async () => titles()[sid]?.ai === 'Named: Plan the first thing', 8000), 'titles.json is beside host.json, with the title Claude gave', titles());

  console.log('\na host killed outright');
  say(file('one', sid), 'SUB-EARLIER', 'q1');
  row(await until(async () => (await count('one', 'SUB-EARLIER')) === 1, 8000), 'the fixture: a subagent\'s line is on the floor');
  handback(file('one', sid), 'BACK-EARLIER', 'q1');
  row(await until(async () => (await holding('one', 'BACK-EARLIER')).length > 0 || (await holding('one', 'SubagentHandback')).length > 0, 8000) && JSON.stringify(await holding('one', 'BACK-EARLIER')) === '["assistant:A helper:BACK-EARLIER"]', 'a subagent\'s report is on the floor once, as its own words under its label', [await holding('one', 'BACK-EARLIER'), await holding('one', 'SubagentHandback')]);
  await sleep(1500);
  row(JSON.stringify(pidRows()).includes('"subs":{"agent-q1.jsonl"'), 'the desk-pids row keeps the subagent\'s place', pidRows());
  await chat('one', 'SLOW 4000');
  row(await until(async () => (await desk('one'))?.working, 10000), 'the fixture: one desk is in a turn, the other idle');
  const was = pidRows().flatMap(({ j }) => JSON.stringify(j).match(/"pid":\d+/g) ?? []);
  await kill(h); const t0 = Date.now();
  say(file('one', sid), 'SUB-LAST', 'q1'); say(file('two', sid2), 'TWO-LAST');
  handback(file('one', sid), 'BACK-LAST', 'q1');
  await sleep(500);
  row((await count('one', 'SUB-LAST')) + (await count('two', 'TWO-LAST')) === 0, 'the fixture: what is written with no host running is not on the floor');
  h = startHost();
  row(await until(async () => / 2 desks/.test(h.log) && (await desk('one'))?.hosted?.live && (await desk('two'))?.hosted?.live, 25000), 'the host starts again with both desks', h.log.slice(-1200));
  console.log(`    (${Date.now() - t0} ms after the kill; pids before it: ${was.join(' ')})`);
  row(await until(async () => /left running by an earlier run of this host; it finishes its turn/.test(h.log), 10000), 'the desk in a turn is taken up while it finishes', h.log.slice(-900));
  row(await until(async () => (await count('one', 'SLOW-DONE')) === 1, 25000), 'the turn it was killed in finishes, and its answer is there once', (await rows('one')).slice(-4).map((r) => `${r.role}:${r.text}`));
  row(await until(async () => (await count('one', 'SUB-LAST')) === 1 && (await count('two', 'TWO-LAST')) === 1, 15000), 'what a subagent and an idle desk wrote meanwhile is there once', [await count('one', 'SUB-LAST'), await count('two', 'TWO-LAST')]);
  row(JSON.stringify(await holding('one', 'BACK-LAST')) === '["assistant:A helper:BACK-LAST"]', 'and a report made with no host running is there once, the same way', await holding('one', 'BACK-LAST'));
  row(await said('one', 'after the kill') && await said('two', 'after the kill too'), 'each desk answers its next message', h.log.slice(-1200));
  row((await desk('one')).hosted.session_id === sid && (await desk('two')).hosted.session_id === sid2, 'on the conversation it had');
  row((await holding('one', 'SubagentHandback')).length === 0 && !(await rows('one')).some((r) => r.role === 'user' && /agent-message|hand-back/i.test(r.text ?? '')), 'no tool row for either, and nothing drawn as the person\'s', [await holding('one', 'SubagentHandback')]);
  row(JSON.stringify(await holding('one', 'BACK-EARLIER')).split('BACK-EARLIER').length === 2, 'the earlier one is not filed again by the start', await holding('one', 'BACK-EARLIER'));
  await sleep(1000); const all = [...(await rows('one')), ...(await rows('two'))].filter((r) => ['user', 'assistant'].includes(r.role)); const seen = new Map(); for (const r of all) seen.set(r.agent + r.role + r.text, (seen.get(r.agent + r.role + r.text) ?? 0) + 1);
  row(![...seen.values()].some((n) => n > 1), 'nothing said is on the floor twice', [...seen].filter(([, n]) => n > 1));

  console.log('\na quit, with something said just before it');
  say(file('one', sid), 'QUIT-LAST'); say(file('one', sid), 'QUIT-SUB-LAST', 'q1');
  const at = Date.now(); const gone = new Promise((r) => h.once('exit', () => r(true))); h.send({ type: 'stop' });
  row(await Promise.race([gone, sleep(25000)]) === true, 'the host stops when asked'); console.log(`    (${Date.now() - at} ms)`);
  row((await count('one', 'QUIT-LAST')) === 1 && (await count('one', 'QUIT-SUB-LAST')) === 1, 'the last words were filed by the stop', [await count('one', 'QUIT-LAST'), await count('one', 'QUIT-SUB-LAST')]);
  h = startHost();
  row(await live('one') && await said('one', 'after the quit') && (await count('one', 'QUIT-LAST')) === 1 && (await count('one', 'QUIT-SUB-LAST')) === 1, 'and are still there once after the next start');
  const bad = hosts.map((x) => x.log).join('\n').split(/\r?\n/).filter((l) => /error|failed|warn|could not/i.test(l)); console.log(`\nhost log lines that say error, failed, warn or could not: ${bad.length}`); for (const l of bad.slice(0, 15)) console.log(`    ${l.slice(0, 260)}`);
} catch (e) { reds++; console.log('STOPPED', e); } finally {
  const h = hosts.at(-1); if (h && h.exitCode === null && h.connected) { const g = new Promise((r) => h.once('exit', r)); h.send({ type: 'stop' }); await Promise.race([g, sleep(12000)]); }
  for (const x of hosts) if (x.exitCode === null && x.signalCode === null) x.kill('SIGKILL'); board.kill('SIGKILL');
  writeFileSync(join(F, 'hosts.log'), hosts.map((x, i) => `=== host ${i + 1}\n${x.log}`).join('\n')); console.log(`\n${tag}: ${reds} red`);
}
process.exit(reds ? 1 : 0);
