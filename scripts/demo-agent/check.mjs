#!/usr/bin/env node
/*
 * The demo stand-in's own check: node scripts/demo-agent/check.mjs
 * (Node 24 first on PATH: `. scripts/node-floor.sh`).
 *
 * Under a scratch HOME, so nothing lands in the operator's ~/.claude:
 *   1. the host's real protocol probe (host/canary.js probeClaude) against
 *      the stand-in: every row passes, so the floor shows no banner;
 *   2. a scripted desk driven through the host's own process code
 *      (host/agent.js): its history, a tool run, a permission and a question
 *      raised as the host reads them, a message taken mid-turn, the reply
 *      with the answer filled in, and the transcript as the floor reads it
 *      (host/claude.js readTranscript), with no "ECHO";
 *   3. a second start of the same desk carries on to its fallback rather
 *      than playing turn one again (a quit and reopen);
 *   4. the CLI's subcommands the app runs at each start answer at once;
 *   5. against a scratch board of this tree (its own port and database): a
 *      desk bound by `claude mcp add` is an agent that has called a tool, and
 *      its board steps put the message and the task on the board.
 * Prints each row and exits 1 on any red.
 */
import { mkdtempSync, mkdirSync, rmSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');

if (!process.env.DEMO_AGENT_CHECK_CHILD) {
  // The host's modules read HOME when they load, so the check runs in a
  // child whose HOME is scratch from its first line.
  // Resolved: on macOS the temp folder is reached through /var, a link to
  // /private/var, and a process's cwd is the resolved path.
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'demo-agent-home-')));
  const c = spawn(process.execPath, [fileURLToPath(import.meta.url)], { stdio: 'inherit', env: { ...process.env, HOME: home, DEMO_AGENT_CHECK_CHILD: '1', ORCH_CANARY: 'off' } });
  c.on('exit', (code) => { if (!process.env.KEEP) rmSync(home, { recursive: true, force: true }); else process.stdout.write(`kept ${home}\n`); process.exit(code ?? 1); });
} else {
  const HOME = process.env.HOME;
  const { probeClaude } = await import(join(ROOT, 'host', 'canary.js'));
  const { Agent } = await import(join(ROOT, 'host', 'agent.js'));
  const { readTranscript, transcriptPath } = await import(join(ROOT, 'host', 'claude.js'));
  let fails = 0;
  const row = (ok, what, saw = '') => { if (!ok) fails++; process.stdout.write(`${ok ? '✓' : '✗'} ${what}${saw ? `  — ${String(saw).replace(/\s+/g, ' ').slice(0, 240)}` : ''}\n`); };
  const BIN = join(HOME, 'bin');
  const wrapper = execFileSync(process.execPath, [join(HERE, 'install.mjs'), BIN, join(HERE, 'example.json')], { encoding: 'utf8' }).trim();

  process.stdout.write('\n1. the host\'s protocol probe\n');
  const probe = await probeClaude({ claude: wrapper, model: 'haiku', dir: join(HOME, 'canary') });
  row(probe.total > 0 && probe.fails === 0, `every check passes (${probe.total - probe.fails} of ${probe.total}, version ${probe.version})`, probe.rows.filter((r) => !r.ok).map((r) => `${r.what}: ${r.saw}`).join(' | '));

  process.stdout.write('\n2. a scripted desk\n');
  const desk = join(HOME, 'Projects', 'billing-api');
  mkdirSync(desk, { recursive: true });
  const next = (a, kind, ms = 30_000) => new Promise((res) => { const t = setTimeout(() => res(null), ms); a.once(kind, (m) => { clearTimeout(t); res(m); }); });
  let a = new Agent({ cwd: desk, env: process.env, claude: wrapper, permissionMode: 'default', shell: process.platform === 'win32' ? null : '/bin/sh' });
  const records = [];
  a.on('record', (r) => records.push(r));
  a.start();
  const initP = next(a, 'init');
  const permP = next(a, 'permission');
  const taken = await a.send('Can you get the rounding fix out?');
  const init = await initP;
  row(taken.ok, 'the message is taken', taken.error);
  const VERSION = JSON.parse(readFileSync(join(BIN, 'demo.json'), 'utf8')).claude_version;
  row(init?.version === VERSION, `init names the version install.mjs wrote (${VERSION})`, JSON.stringify(init));
  const perm = await permP;
  row(records.some((r) => r.type === 'assistant' && r.message?.content?.some((c) => c.type === 'tool_use' && c.name === 'Bash' && c.input?.command === 'npm run build')), 'the tool run is said as a Bash tool_use (the desk reads working)');
  row(perm?.tool === 'Bash' && /git push/.test(JSON.stringify(perm?.input)) && (perm?.suggestions?.length ?? 0) > 0, 'the permission arrives as the host reads one, with a "don\'t ask again" row', JSON.stringify(perm));
  const mid = await a.send('Also keep the old endpoint, please.');
  row(mid.ok, 'a message sent while the permission stands is held, then taken', mid.error);
  const qP = next(a, 'question');
  const resP = next(a, 'result', 60_000);
  a.allow(perm?.request_id, perm?.input);
  const q = await qP;
  row(q?.questions?.[0]?.question === "Ship it today or with Friday's release?", 'the question arrives as the host reads one', JSON.stringify(q?.questions));
  a.allow(q?.request_id, { ...(q?.input ?? {}), answers: { "Ship it today or with Friday's release?": 'Friday' } });
  const res = await resP;
  row(res?.ok && res.text === "Pushed. Shipping Friday, as you said.\n\nAnd yes, I'll keep the old endpoint until Friday.", 'the reply fills in the answer and answers the mid-turn message', res?.text);
  await new Promise((r) => setTimeout(r, 300));
  const sid = a.sessionId;
  const tr = await readTranscript(transcriptPath(desk, sid));
  const turns = tr.turns ?? [];
  const texts = turns.map((t) => `${t.role}:${t.tool_name ?? ''}:${t.text ?? ''}`);
  const twoDaysAgo = new Date(Date.now() - 2 * 86400000); twoDaysAgo.setHours(16, 2, 0, 0);
  row(turns[0]?.role === 'user' && /off by a cent/.test(turns[0].text) && new Date(turns[0].at).getTime() === twoDaysAgo.getTime(), 'the history is the conversation\'s first turn, dated as the script says ("-2d 16:02")', `${texts[0]} at ${turns[0]?.at}`);
  row(turns.some((t) => t.role === 'tool' || t.tool_name === 'Bash'), 'tool runs are on the transcript as the floor reads them', texts.join(' | '));
  row(turns.some((t) => t.role === 'user' && /old endpoint/.test(t.text)), 'the mid-turn message is on the transcript as the operator\'s', texts.join(' | '));
  row(!texts.some((t) => /ECHO/.test(t)), 'no "ECHO" anywhere');
  await a.stop();

  process.stdout.write('\n3. a second start (a quit and reopen)\n');
  a = new Agent({ cwd: desk, env: process.env, claude: wrapper, resume: sid, permissionMode: 'default', shell: '/bin/sh' });
  a.start();
  const init2P = next(a, 'init');
  const noteP = next(a, 'result', 30_000);
  await a.send('<meeting-room>You are now in a meeting room with billing-db and the operator. This note needs no reply.</meeting-room>');
  const note = await noteP;
  row(note?.ok && note.text === '', 'a board notice (a room\'s enter note) gets no reply', JSON.stringify(note?.text));
  const res2P = next(a, 'result', 30_000);
  await a.send('How is it going?');
  const init2 = await init2P;
  const res2 = await res2P;
  row(init2?.session_id === sid, 'it resumes the same conversation', `${init2?.session_id} vs ${sid}`);
  row(['On it.', "Give me a minute, I'm in the middle of the export."].includes(res2?.text), 'and carries on to the fallback, not turn one again', res2?.text);
  await a.stop();

  process.stdout.write('\n4. the CLI\n');
  const run = (...args) => { const t = Date.now(); const o = execFileSync(wrapper, args, { encoding: 'utf8', cwd: desk }); return { o, ms: Date.now() - t }; };
  let r = run('--version');
  let real = null; try { real = execFileSync('claude', ['--version'], { encoding: 'utf8', timeout: 20_000 }).trim(); } catch { /* none on PATH */ }
  row(r.o.trim() === (real ?? '2.1.330 (Claude Code)').trim() || (real && r.o.trim() === `${real.split(/\s/)[0]} (Claude Code)`), '--version is this machine\'s Claude Code\'s ("auto")', `${r.o.trim()} vs ${real}`);
  r = run('plugin', 'list', '--json');
  row(r.o.trim() === '[]', 'plugin list --json is empty before an install', r.o);
  run('plugin', 'marketplace', 'add', join(HOME, 'mk'));
  run('plugin', 'install', 'orchestratinator@orchestratinator-app');
  r = run('plugin', 'update', 'orchestratinator@orchestratinator-app');
  row(r.ms < 2000, `plugin update answers at once (${r.ms} ms)`);
  r = run('plugin', 'list', '--json');
  row(/"id":"orchestratinator@orchestratinator-app"/.test(r.o), 'and lists what was installed', r.o);
  r = run('auth', 'status', '--json');
  row(JSON.parse(r.o).loggedIn === true, 'auth status says signed in', r.o);
  run('mcp', 'add', '-s', 'local', '--transport', 'http', 'orchestratinator', 'http://127.0.0.1:1/mcp', '-H', 'X-Channel: trailhead-app', '-H', 'X-Agent: ios-developer');
  r = run('mcp', 'list');
  row(/orchestratinator: http:\/\/127\.0\.0\.1:1\/mcp/.test(r.o), 'mcp add -s local is read back', r.o);
  process.stdout.write('\n4b. a configuration directory of its own (CLAUDE_CONFIG_DIR, as the desktop app sets it)\n');
  {
    const CONF = join(HOME, 'app-claude');
    const deskC = join(HOME, 'Projects', 'billing-db');
    mkdirSync(deskC, { recursive: true });
    const envC = { ...process.env, CLAUDE_CONFIG_DIR: CONF };
    execFileSync(wrapper, ['mcp', 'add', '-s', 'local', '--transport', 'http', 'orchestratinator', 'http://127.0.0.1:1/mcp', '-H', 'X-Channel: billing', '-H', 'X-Agent: billing-db'], { cwd: deskC, env: envC });
    const cfgC = (() => { try { return JSON.parse(readFileSync(join(CONF, '.claude.json'), 'utf8')); } catch { return null; } })();
    row(!!cfgC?.projects?.[deskC]?.mcpServers?.orchestratinator, 'mcp add -s local writes <config dir>/.claude.json, where the host reads desks (host/identity.js)', JSON.stringify(cfgC?.projects ?? null).slice(0, 160));
    const c = new Agent({ cwd: deskC, env: envC, claude: wrapper, permissionMode: 'default', shell: '/bin/sh' });
    c.start();
    const endC = next(c, 'result', 30_000);
    await c.send('Status?');
    await endC;
    const sidC = c.sessionId;
    await c.stop();
    let inConf = false; try { inConf = readFileSync(join(CONF, 'projects', deskC.replace(/[^A-Za-z0-9]/g, '-'), `${sidC}.jsonl`), 'utf8').length > 0; } catch { /* not there */ }
    row(inConf, 'and its transcript is under the config directory, where the host reads it (ORCH_CLAUDE_HOME)');
  }

  process.stdout.write('\n5. the board\n');
  const PORT = Number(process.env.DEMO_AGENT_CHECK_PORT) || 8964;
  const BOARD = `http://127.0.0.1:${PORT}`;
  // An idle MCP session swept after 3 s, not 15 min, so a desk counts as
  // connected only by a stream it holds open, as Claude Code does.
  // A key of its own, as the app's board has one and its bindings carry it:
  // none of this session's ORCH_ settings reach it, and an explicit token
  // outranks the repo's .env.
  const KEY = 'demo-agent-check-key';
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORCH_')));
  const server = spawn(process.execPath, ['src/server.js'], { cwd: ROOT, env: { ...own, ORCH_AUTH_TOKEN: KEY, SESSION_TTL_MINUTES: '0.05', ORCH_SESSION_SWEEP_MS: '500', PORT: String(PORT), DB_PATH: join(HOME, 'board.db'), ORCH_UPLOAD_DIR: join(HOME, 'staged') }, stdio: ['ignore', 'ignore', 'pipe'] });
  let serverErr = '';
  server.stderr.on('data', (d) => { serverErr += d; });
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(`${BOARD}/health`)).ok; } catch { await new Promise((r) => setTimeout(r, 200)); } }
    row(up, `the scratch board is up on ${PORT}`, up ? '' : serverErr.slice(-300));
    const copy = join(HOME, 'Studio', 'larchway-site', 'site-copy');
    mkdirSync(copy, { recursive: true });
    execFileSync(wrapper, ['mcp', 'add', '-s', 'local', '--transport', 'http', 'orchestratinator', `${BOARD}/mcp`, '-H', 'X-Channel: larchway-site', '-H', 'X-Agent: site-copy', '-H', `x-orchestratinator-key: ${KEY}`], { cwd: copy });
    const authed = { headers: { 'x-orchestratinator-key': KEY } };
    a = new Agent({ cwd: copy, env: process.env, claude: wrapper, permissionMode: 'default', shell: '/bin/sh' });
    a.start();
    const res3P = next(a, 'result', 60_000);
    await a.send('Is the pricing copy ready for Site Builder?');
    const res3 = await res3P;
    row(res3?.text === 'Sent the copy and opened the layout task for Site Builder.', 'the board-calling turn ends in its reply', res3?.text);
    // Connected while its process runs, as a real Claude Code holding its
    // MCP stream is, past the turn that made the calls.
    await new Promise((r) => setTimeout(r, 5000));
    const live = await (await fetch(`${BOARD}/api/state`, authed)).json();
    row(live.totals?.connected >= 1, `the desk counts as connected while its Claude Code runs (board view: ${live.totals?.connected} connected)`, JSON.stringify(live.totals));
    await a.stop();
    const act = await (await fetch(`${BOARD}/api/activity?limit=50&channel=larchway-site`, authed)).json();
    const rows = act.events ?? act.rows ?? act;
    const kinds = rows.map((r) => `${r.kind}:${r.actor}:${r.title ?? ''}`);
    row(rows.some((r) => r.kind === 'task.opened' && r.actor === 'site-copy' && r.title === 'Lay out the pricing page'), 'open_task put the task on the board, from the desk', kinds.join(' | '));
    row(rows.some((r) => r.kind === 'task.done' && r.actor === 'site-copy'), 'complete_task by title found the task and closed it', kinds.join(' | '));
    row(rows.some((r) => r.kind === 'message' && r.actor === 'site-copy' && /copy is in your folder/.test(r.detail ?? '')), 'send_message put the message on the board', kinds.join(' | '));
    const state = await (await fetch(`${BOARD}/api/state`, authed)).json();
    // The agents row a tool call makes (store.touchAgent): what the desk's
    // menu and the board view read.
    const find = (o) => (o && typeof o === 'object' ? (o.agent === 'site-copy' && o.last_action ? o : Object.values(o).map(find).find(Boolean)) : null);
    const agent = find(state);
    row(!!agent, 'the desk is an agent on the board that has called a tool', JSON.stringify(agent));
    const tr3 = await readTranscript(transcriptPath(copy, a.sessionId));
    const tools3 = (tr3.turns ?? []).filter((t) => t.role === 'tool').map((t) => t.tool_name);
    row(['send_file', 'open_task', 'send_message', 'complete_task'].every((n) => tools3.some((t) => t?.endsWith(n))), 'each board call is a tool line on the desk', tools3.join(' '));
    process.stdout.write('  (send_file needs the host that reads the file, so it is proved in the app, not here)\n');

    // The host's own protocol check, run by a real host on this stand-in:
    // unseeded, it checks the version and says so on every desk; seeded
    // (seed-canary.mjs), it has the result already and says nothing.
    const hostRun = async (tag, seed) => {
      const conf = join(HOME, `host-${tag}`, 'host.json');
      mkdirSync(dirname(conf), { recursive: true });
      if (seed) execFileSync(process.execPath, [join(HERE, 'seed-canary.mjs'), join(ROOT, 'host'), conf, VERSION]);
      const env = { ...own, HOME, ORCH_URL: BOARD, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: join(HOME, 'Studio'), ORCH_HOST_ID: `demo-check-${tag}`, ORCH_HOST_NAME: 'Studio Mac', ORCH_HOST_CLAUDE: wrapper, ORCH_HOST_CONFIG: conf, ORCH_HOST_WATCH_MS: '300' };
      const h = spawn(process.execPath, ['host/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let log = '';
      h.stdout.on('data', (d) => { log += d; });
      h.stderr.on('data', (d) => { log += d; });
      for (let i = 0; i < 150 && !/checked with the floor's protocol probe|answered \d+ of the floor's/.test(log); i++) await new Promise((r) => setTimeout(r, 200));
      if (seed) await new Promise((r) => setTimeout(r, 6000));
      h.kill('SIGTERM');
      await new Promise((r) => h.once('exit', r));
      return log;
    };
    const unseeded = await hostRun('unseeded', false);
    row(/checked with the floor's protocol probe: it speaks what the floor reads \((\d+) of \1\)/.test(unseeded), 'a real host checks the stand-in itself: every row of the probe, and says so in its log', (/.*protocol probe.*/.exec(unseeded) ?? [unseeded.slice(-200)])[0]);
    const seeded = await hostRun('seeded', true);
    row(!/protocol probe/.test(seeded) && /registered|host/.test(seeded), 'seeded with seed-canary.mjs, the host runs no check and says nothing', (/.*protocol probe.*/.exec(seeded) ?? [seeded.slice(-160)])[0]);
  } finally {
    server.kill('SIGTERM');
  }

  process.stdout.write(`\n${fails ? `${fails} red` : 'all green'}\n`);
  process.exit(fails ? 1 : 0);
}
