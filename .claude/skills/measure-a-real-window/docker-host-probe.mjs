// One host against one Docker board: docker-host-probe.sh runs this, once a
// pairing. PORT=<its container's> node docker-host-probe.mjs <new|old> <all|v4> <scratch folder>
//   new|old  whose host/index.js runs: <scratch>/new or <scratch>/old
//   all|v4   which container: published on every address (as compose does), or
//            on 127.0.0.1 alone, where a localhost read as ::1 is refused
// Two real Claude Code desks. A "·" line is a reading, not a verdict.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, realpathSync, openSync, existsSync } from 'node:fs';
const [WHICH, PUB, S] = process.argv.slice(2);
const PORT = Number(process.env.PORT), HOST = `dhp-${WHICH}-${PUB}`, BOX = HOST, CH = HOST;
const T = `${S}/run/${WHICH}-${PUB}-${Date.now()}`; mkdirSync(`${T}/folders`, { recursive: true }); mkdirSync(`${T}/host`);
const B = `http://127.0.0.1:${PORT}`, KEY = readFileSync(`${S}/key`, 'utf8').trim(), LOG = `${T}/host.log`; writeFileSync(LOG, '');
const SHA = execFileSync('git', ['-C', `${S}/upd-${WHICH}-${PUB}`, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const t0 = Date.now(); const out = [];
const row = (ok, what, saw = '') => { const l = `${ok === null ? '·' : ok ? '✓' : '✗'} [${WHICH} ${PUB}] ${what}${saw !== '' ? ` — ${String(saw).replace(/\s+/g, ' ').slice(0, 260)}` : ''}`; out.push(ok); console.log(l); };
const json = async (p, body) => { const r = await fetch(`${B}${p}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const until = async (fn, ms = 60_000, every = 400) => { const end = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const desk = async (a) => (await json('/api/floor')).body.channels.find((c) => c.channel === CH)?.desks?.find((d) => d.agent === a) ?? null;
const rows = async (a) => (await json(`/api/floor/turns?channel=${CH}&agent=${a}&limit=500`)).body.rows ?? [];
const said = (a, re, ms) => until(async () => (await rows(a)).find((r) => r.role === 'assistant' && re.test(r.text ?? '')), ms);
const chat = (agent, text, files) => json('/api/floor/chat', { channel: CH, agent, text, ...(files ? { files } : {}) });
const age = async () => { const h = (await json('/api/floor')).body.hosts?.find((x) => x.host_id === HOST); return h?.last_seen ? Math.round((Date.now() - Date.parse(h.last_seen)) / 1000) : null; };
const log = () => readFileSync(LOG, 'utf8');
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PORT$|ORCH_|CLAUDE_CODE_|CLAUDECODE|AI_AGENT|CLAUDE_PID|CLAUDE_EFFORT)/.test(k)));
Object.assign(env, { ORCH_ADDONS_LIST: process.env.ORCH_ADDONS_LIST || 'off', ORCH_URL: `http://localhost:${PORT}`, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ID: HOST, ORCH_HOST_NAME: HOST, ORCH_HOST_ROOTS: `${T}/folders`, ORCH_HOST_CONFIG: `${T}/host/host.json`, ORCH_CANARY: 'off', ORCH_HOST_HEARTBEAT_MS: '1500', ORCH_HOST_SUPERVISED: '1', ORCH_HOST_CLONE: `${S}/upd-${WHICH}-${PUB}`, ORCH_UPDATE_FETCH_URL: `${S}/new`, ORCH_HOST_DOCKER: '/nonexistent/docker' });
const start = (more = {}) => { const fd = openSync(LOG, 'a'); const p = spawn(process.execPath, [`${S}/${WHICH}/host/index.js`], { env: { ...env, ...more }, stdio: ['ignore', fd, fd] }); p.gone = new Promise((r) => p.once('exit', (c, s) => r({ c, s, at: Date.now() }))); return p; };
const conns = (p) => { try { return [...new Set(execFileSync('lsof', ['-nP', '-a', '-p', String(p.pid), '-iTCP', '-sTCP:ESTABLISHED'], { encoding: 'utf8' }).split('\n').map((l) => /->(\S+)/.exec(l)?.[1]).filter(Boolean))].join(' '); } catch { return 'none'; } };
let h = start();
// Ended from outside: the host goes too, and it stops its desks.
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, async () => { h.kill('SIGTERM'); await Promise.race([h.gone, sleep(25_000)]); h.kill('SIGKILL'); process.exit(130); });
try {
  row(!!(await until(async () => (await age()) !== null && (await age()) < 5, 20_000)), 'the host registers with the Docker board', /localhost is .*/.exec(log())?.[0] ?? 'no address line in the log');
  const root = realpathSync(`${T}/folders`), M = `MARK-${Date.now()}`;
  for (const a of ['one', 'two']) mkdirSync(`${root}/${a}`);
  writeFileSync(`${root}/one/notes.txt`, `${M}-SENT\nline two\n`);
  await json('/api/floor/browse', { host_id: HOST, path: root }); await sleep(2000);
  for (const a of ['one', 'two']) { const r = await json('/api/floor/desk', { host_id: HOST, path: `${root}/${a}`, channel: CH, agent: a }); if (r.status !== 200) row(false, `take desk ${a}`, JSON.stringify(r)); }
  row(!!(await until(async () => (await desk('one'))?.hosted?.live && (await desk('two'))?.hosted?.live, 40_000)), 'two desks are seated, live');
  row(null, 'the host is connected to', conns(h));
  const up = await fetch(`${B}/api/floor/upload?name=up.txt&type=text%2Fplain`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: `${M}-UP\n` }).then((r) => r.json());
  const [,] = await Promise.all([chat('one', 'Reply with exactly: READY'), chat('two', 'Read the attached file and reply with exactly its first line, nothing else.', [up.id])]);
  row(!!(await said('one', /READY/, 90_000)), 'a message to a desk is answered on the floor (each way)');
  row(!!(await said('two', new RegExp(`${M}-UP`), 90_000)), 'an attachment, board to host: the agent reads the file\'s words');
  await chat('one', 'Use the send_file tool of the orchestratinator board to send notes.txt (in your folder) to the agent named two, with the note "please read this". Then reply with exactly SENT-OK if the tool said it was sent, or the tool\'s error if not.');
  const s = await said('one', /SENT-OK|error|refus|could not/i, 120_000);
  const got = await until(async () => (await rows('two')).find((r) => /Attached by one:[\s\S]*notes\.txt/.test(r.text ?? '')), 60_000);
  const path = /- (\/.*notes\.txt)/.exec(got?.text ?? '')?.[1];
  row(/SENT-OK/.test(s?.text ?? '') && !!path && existsSync(path) && readFileSync(path, 'utf8') === `${M}-SENT\nline two\n`, 'a file, host to board (send_file), delivered whole to the other desk', s?.text);
  // the board's container restarted under the running host
  execFileSync('docker', ['restart', '-t', '3', BOX]); const back = Date.now();
  row(!!(await until(async () => (await age()) !== null && (await age()) < 4 && Date.now() - back > 4000, 60_000)), 'the container restarted: the host is heard again', `${Math.round((Date.now() - back) / 1000)} s after it was up`);
  await chat('one', 'Reply with exactly: AGAIN');
  row(!!(await said('one', /AGAIN/, 90_000)), 'and a message after it is answered');
  row(null, 'the host is connected to', conns(h));
  // the update: already on the board's commit, so its server step is decided by /health alone
  execFileSync('docker', ['exec', BOX, 'node', '-e', `new (require('better-sqlite3'))('/data/orchestratinator.db').prepare("INSERT INTO host_outbox (host_id, channel, agent, kind, payload) VALUES (?, '*', '*', 'update', ?)").run('${HOST}', JSON.stringify({ run_id: 0, commit: '${SHA}', branch: 'main', repo: 'none/none' }))`]);
  const g = await Promise.race([h.gone, sleep(60_000).then(() => null)]);
  row(/server skipped — the board already answers as \S+ at [0-9a-f]+/.test(log()) && !!g, 'an update reads the board\'s /health and ends in the host\'s own exit', (log().match(/update [0-9a-f]{7,}: .*/g) ?? []).slice(-6).join(' | '));
  // the fault itself: Node's four file workers held, the connections cut by a container restart
  const flag = `${T}/hold-now`;
  writeFileSync(`${T}/hold.mjs`, `import fs, { existsSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
if (/host[\\\\/]index\\.js$/.test(process.argv[1] ?? '')) { delete process.env.NODE_OPTIONS; const t = setInterval(() => { if (!existsSync(${JSON.stringify(flag)})) return; clearInterval(t); const p = ${JSON.stringify(flag)} + '.pipe'; execFileSync('mkfifo', [p]); for (let i = 0; i < 4; i++) fs.open(p, 'r', () => {}); }, 50); t.unref(); }`);
  h = start({ NODE_OPTIONS: `--import file://${T}/hold.mjs` });
  await until(async () => (await age()) < 3, 20_000); await sleep(3000);
  await chat('one', 'Reply with exactly: BEFORE-HOLD'); row(!!(await said('one', /BEFORE-HOLD/, 90_000)), 'started again as launchd would: a message is answered');
  writeFileSync(flag, ''); await sleep(1000);
  execFileSync('docker', ['restart', '-t', '3', BOX]); await until(async () => (await json('/health')).status === 200, 20_000);
  await chat('one', 'Reply with exactly: WHILE-HELD').catch(() => {});
  const ans = await said('one', /WHILE-HELD/, 35_000); const a = await age();
  row(!!ans && a !== null && a < 12, 'file workers held, connections cut: the host still answers', `answered ${!!ans}, last heard ${a} s ago`);
} catch (e) { row(false, 'the driver stopped', e.stack); }
const k = Date.now(); if (h.exitCode === null) { h.kill('SIGTERM'); const g = await Promise.race([h.gone, sleep(25_000).then(() => null)]); if (!g) { h.kill('SIGKILL'); await h.gone; } row(!!g, 'it stops on SIGTERM', g ? `${g.at - k} ms` : 'not in 25 s, killed'); }
console.log(`[${WHICH} ${PUB}] ${out.filter((x) => x === false).length} red of ${out.filter((x) => x !== null).length}, ${Math.round((Date.now() - t0) / 1000)} s, ${T}`);
process.exitCode = out.includes(false) ? 1 : 0;
