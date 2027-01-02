// What a desk's tools leave running in the background, and what a desk's
// end costs, on a real Claude Code on Windows (core-windows, 0.19.9 review,
// 2026-12-20). One scratch board and this tree's host, hidden; a desk on
// haiku whose folder allows Bash and PowerShell. Run from a core tree's root:
//   node <this> <port> C|A|B
// C (the ruling since 0.19.9, "as on a Mac and in 0.19.8"): a `ping -t … &`
//   and a run_in_background ping, then Start new, claude.exe killed by pid,
//   Leave, host stop ({type:'stop'}). Q_CASES=start,kill,leave,stop picks;
//   Q_ONLYAMP=1 the `&` ping alone (Start new always: the board refuses it
//   with 409 "has a job running" while a run_in_background task runs).
//   Expected: the `&` ping alive at +10 s on all four; the run_in_background
//   one alive on a kill, and gone on Leave and stop because Claude Code ends
//   its own task when its input is closed (0.19.8 the same).
//   Q_INJOB=1 also reads, by injob.ps1, whether each ping is in the desk's job
//   (Local\orchestratinator-desk-<pid>) and in any job.
// A: a Start-Process ping (its parent PowerShell gone), then a kill and Start new.
// B: times seat, a message, Stop of a turn, Stop of a leftover after a host
//   kill, Leave. Q_FAKEROOT=1 makes only the desk-job helper's PowerShell
//   missing (fakeroot-preload.mjs): Node itself will not start with SystemRoot
//   at a folder with no Windows in it ("Assertion failed: ncrypto::CSPRNG").
// It ends only the pids it or its desk started, and removes its folder, its
// ~/.claude.json entry and its ~/.claude/projects folder. Let it end by itself.
import { spawn, fork, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync, openSync, closeSync, realpathSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const PORT = Number(process.argv[2]), MODE = process.argv[3], B = `http://127.0.0.1:${PORT}`, H = `desk-bg-${PORT}`, CH = 'probe', A = 'pat';
const ST = join(realpathSync(tmpdir()), `desk-bg-${PORT}`); rmSync(ST, { recursive: true, force: true });
const folder = join(ST, 'folders', A);
const CJ = join(homedir(), '.claude.json');
const isOurs = (k) => resolve(k).toLowerCase() === resolve(folder).toLowerCase();
const projectsDir = join(homedir(), '.claude', 'projects');
const munged = folder.replace(/[^A-Za-z0-9]/g, '-');
const projectDirs = () => { try { return readdirSync(projectsDir).filter((n) => n.toLowerCase() === munged.toLowerCase()); } catch { return []; } };
const entries = () => { try { return Object.keys(JSON.parse(readFileSync(CJ, 'utf8')).projects ?? {}).filter(isOurs); } catch { return []; } };
const hadEntries = new Set(entries()), hadDirs = new Set(projectDirs());
mkdirSync(join(folder, '.claude'), { recursive: true });
writeFileSync(join(folder, '.claude', 'settings.json'), JSON.stringify({ model: 'haiku', permissions: { allow: ['Bash', 'PowerShell'] } }) + '\n');
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE)/.test(k)));
env.ORCH_ADDONS_LIST = process.env.ORCH_ADDONS_LIST || 'off'; // never the public list
const fakeRoot = join(ST, 'fakeroot'); mkdirSync(join(fakeRoot, 'System32'), { recursive: true });
const preload = new URL('./fakeroot-preload.mjs', import.meta.url).href;
const hostEnv = process.env.Q_FAKEROOT ? { ...env, Q_FAKEROOT_DIR: fakeRoot, NODE_OPTIONS: `--import=${preload}` } : env;
const KEY = randomBytes(16).toString('hex'), LOG = join(ST, 'host.log');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now();
const secs = (t) => `${((now() - t) / 1000).toFixed(1)} s`;
const j = async (p, b) => { const r = await fetch(B + p, { method: b === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: b === undefined ? undefined : JSON.stringify(b) }); const x = await r.json().catch(() => ({})); return Array.isArray(x) ? x : { status: r.status, ...x }; };
const until = async (fn, ms = 60_000, every = 250) => { const end = now() + ms; for (;;) { const v = await fn(); if (v) return v; if (now() > end) return null; await sleep(every); } };
const desk = async () => ((await j('/api/floor')).channels?.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === A);
const session = async () => (await desk())?.hosted?.session_id ?? null;
const logText = () => { try { return readFileSync(LOG, 'utf8'); } catch { return ''; } };
const deskPids = () => [...logText().matchAll(/pat: Claude Code started \(pid (\d+)\)/g)].map((m) => Number(m[1]));
const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
const transcript = (s) => { for (const d of projectDirs()) { try { return readFileSync(join(projectsDir, d, `${s}.jsonl`), 'utf8'); } catch { /* not yet */ } } return ''; };
const said = (s, re, from = 0) => transcript(s).slice(from).split('\n').some((l) => /"type":"assistant"/.test(l) && re.test(l));
const ps = (cmd) => { try { return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', windowsHide: true }).trim(); } catch { return ''; } };
const pings = (mark) => ps(`Get-CimInstance Win32_Process -Filter "Name='PING.EXE'" | Where-Object { $_.CommandLine -like '*${mark}*' } | ForEach-Object { $_.ProcessId }`).split(/\s+/).filter(Boolean).map(Number);
const mine = new Set();
const injob = (desk, p) => { try { return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', new URL('./injob.ps1', import.meta.url).pathname.replace(/^\//, ''), String(desk), String(p)], { encoding: 'utf8', windowsHide: true }).trim(); } catch (e) { return `check failed: ${e.message.slice(0, 80)}`; } };
const v = execFileSync(join(homedir(), '.local', 'bin', 'claude.exe'), ['--version'], { encoding: 'utf8', windowsHide: true }).trim();
const tree = (() => { try { return JSON.parse(readFileSync('package.json', 'utf8')).version; } catch { return '?'; } })();
console.log(`desk-background-probe ${MODE}: tree ${tree} (${process.cwd()}), Claude Code ${v}, board :${PORT}${process.env.Q_FAKEROOT ? `, desk-job PowerShell as under SystemRoot=${fakeRoot}` : ''}`);
const out = openSync(join(ST, 'board.log'), 'a'), hout = openSync(LOG, 'a');
const board = spawn(process.execPath, ['src/server.js'], { env: { ...env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: join(ST, 'board.db'), ORCH_AUTH_TOKEN: KEY }, stdio: ['ignore', out, out], windowsHide: true });
let host = null;
const startHost = () => { const h = fork('host/index.js', [], { env: { ...hostEnv, ORCH_AUTH_TOKEN: KEY, ORCH_URL: B, ORCH_HOST_ID: H, ORCH_HOST_NAME: H, ORCH_HOST_ROOTS: join(ST, 'folders'), ORCH_HOST_CONFIG: join(ST, 'host.json'), ORCH_CLAUDE_VERSION_FILE: join(ST, 'claude-version.json'), ORCH_CANARY: 'off', ORCH_TMUX: join(ST, 'no-tmux') }, stdio: ['ignore', hout, hout, 'ipc'], windowsHide: true }); h.on('error', () => {}); return h; };
const chat = (text) => j('/api/floor/chat', { channel: CH, agent: A, text });
const turn = async (text, re, ms = 90_000) => { const s0 = await session(); const from = s0 ? transcript(s0).length : 0; const t = now(); const r = await chat(text); const ok = await until(async () => { const s = await session(); return s && said(s, re, s === s0 ? from : 0); }, ms, 300); return { sent: r.error ? JSON.stringify(r) : 'sent', ok: !!ok, took: secs(t) }; };
try {
  if (!await until(async () => { try { return (await fetch(`${B}/health`)).ok; } catch { return false; } }, 10_000)) throw new Error('no board');
  host = startHost();
  await until(async () => (await j('/api/floor')).hosts?.some((h) => h.host_id === H), 20_000);
  await j('/api/floor/browse', { host_id: H, path: join(ST, 'folders') }); await sleep(1500);
  let t = now();
  const r = await j('/api/floor/desk', { host_id: H, path: folder, channel: CH, agent: A });
  const seated = await until(async () => { const d = await desk(); return d?.hosted?.held === 'floor' && d?.hosted?.session_id && !String(d.hosted.session_id).startsWith('host:') ? d : null; }, 60_000);
  console.log(`seat: ${r.error ? JSON.stringify(r) : 'ok'}; running (held: floor) after ${seated ? secs(t) : 'NEVER'}; desk pid ${deskPids().at(-1)}`);
  if (MODE === 'C') {
    const seat = async () => { const t0 = now(); const r2 = await j('/api/floor/desk', { host_id: H, path: folder, channel: CH, agent: A }); const ok = await until(async () => { const d = await desk(); return d?.hosted?.held === 'floor' && d?.hosted?.session_id && !String(d.hosted.session_id).startsWith('host:') ? d : null; }, 60_000); return `${r2.error ? JSON.stringify(r2) : 'ok'}, running after ${ok ? secs(t0) : 'NEVER'}`; };
    const all4 = { start: ['71', '72', 'Start new', 'LIVES'], kill: ['73', '74', 'claude.exe killed by pid', 'LIVES'], leave: ['75', '76', 'Leave', 'GONE'], stop: ['77', '78', 'host stop', 'GONE'] };
    const cases = (process.env.Q_CASES ?? 'start,kill,leave,stop').split(',').map((k) => all4[k]);
    for (const [a, b, how, bgWant] of cases) {
      const ONLYAMP = !!process.env.Q_ONLYAMP || how === 'Start new';
      const ma = `127.0.0.${a}`, mb = `127.0.0.${b}`;
      if (pings(ma).length || pings(mb).length) throw new Error(`a ping on ${ma}/${mb} was already running`);
      if (how === 'host stop' && !(await desk())?.hosted) console.log(`(re-seat after Leave) ${await seat()}`);
      const m = await turn(ONLYAMP ? `Use the Bash tool once, not in the background, to run exactly: ping -t ${ma} > /dev/null 2>&1 &   Then reply with the one word started.` : `Use the Bash tool twice. First call, run exactly: ping -t ${ma} > /dev/null 2>&1 &   Second call, with run_in_background set to true, run exactly: ping -t ${mb}   Then reply with the one word started.`, /\bstarted\b/i);
      const pa = await until(() => { const x = pings(ma); return x.length ? x : null; }, 20_000, 1000) ?? [];
      const pb = ONLYAMP ? [] : await until(() => { const x = pings(mb); return x.length ? x : null; }, 20_000, 1000) ?? [];
      [...pa, ...pb].forEach((x) => mine.add(x));
      const dp = deskPids().at(-1);
      console.log(`(${how}: want the & ping alive${ONLYAMP ? '' : `, the run_in_background one ${bgWant === 'LIVES' ? 'alive' : 'gone (Claude Code ends it)'}`}) message: ${m.sent}, answered ${m.ok ? `yes (${m.took})` : 'NO'}; & ping ${pa.join(',') || 'NOT FOUND'}, run_in_background ping ${pb.join(',') || 'NOT FOUND'}, desk pid ${dp}`);
      if (process.env.Q_INJOB) for (const x of [...pa, ...pb]) console.log(`  before: ping ${x}: ${injob(dp, x)}`);
      const mark0 = logText().length; t = now();
      if (how === 'Start new') console.log(`  Start new: ${JSON.stringify(await j('/api/floor/reopen', { channel: CH, agent: A, session_id: null }))}`);
      else if (how.startsWith('claude')) { try { process.kill(dp); } catch (e) { console.log(`  kill: ${e.code}`); } }
      else if (how === 'Leave') console.log(`  Leave: ${JSON.stringify(await j('/api/floor/desk/leave', { channel: CH, agent: A }))}`);
      else { host.send({ type: 'stop' }); }
      let last = '';
      for (const at of [1000, 3000, 10000]) { await sleep(at - (now() - t)); last = [...pa, ...pb].map((x) => alive(x) ? 'RUNNING' : 'gone').join('/'); console.log(`  +${at / 1000} s: desk pid ${dp} ${alive(dp) ? 'running' : 'gone'}; & ping ${pa.map((x) => `${x} ${alive(x) ? 'RUNNING' : 'gone'}`).join(', ')}; bg ping ${pb.map((x) => `${x} ${alive(x) ? 'RUNNING' : 'gone'}`).join(', ')}`); }
      if (process.env.Q_INJOB) for (const x of [...pa, ...pb]) if (alive(x)) console.log(`  after: ping ${x}: ${injob(dp, x)}`);
      const all = [...pa, ...pb]; const ok = pa.length === 1 && alive(pa[0]) && (ONLYAMP || (pb.length === 1 && alive(pb[0]) === (bgWant === 'LIVES')));
      console.log(`  => ${ok ? 'PASS' : 'BREAK'}`);
      for (const l of logText().slice(mark0).split(/\r?\n/).filter((x) => /pat|job|stop/i.test(x)).slice(0, 5)) console.log(`  log: ${l.slice(0, 200)}`);
      for (const x of all) if (alive(x)) { try { process.kill(x); } catch {} }
      if (how === 'host stop') { await sleep(3000); host = null; }
    }
  } else if (MODE === 'A') {
    for (const [mark, how] of [['127.0.0.77', 'claude.exe killed by pid'], ['127.0.0.78', 'Start new']]) {
      if (pings(mark).length) throw new Error(`a ping on ${mark} was already running`);
      const m = await turn(`Use the Bash tool to run exactly this one command: powershell -NoProfile -Command "Start-Process -WindowStyle Hidden ping -ArgumentList '-t','${mark}'"  Then reply with the one word started.`, /\bstarted\b/i);
      const p = await until(() => { const x = pings(mark); return x.length ? x : null; }, 20_000, 1000) ?? [];
      p.forEach((x) => mine.add(x));
      const dp = deskPids().at(-1);
      console.log(`(${how}) message: ${m.sent}, answered ${m.ok ? `yes (${m.took})` : 'NO'}; background ping ${p.join(',') || 'NOT FOUND'}, desk pid ${dp}`);
      const mark0 = logText().length; t = now();
      if (how.startsWith('claude')) { try { process.kill(dp); } catch (e) { console.log(`  kill: ${e.code}`); } }
      else console.log(`  Start new: ${JSON.stringify(await j('/api/floor/reopen', { channel: CH, agent: A, session_id: null }))}`);
      for (const at of [1000, 3000, 10000]) { await sleep(at - (now() - t)); console.log(`  +${at / 1000} s: desk pid ${dp} ${alive(dp) ? 'running' : 'gone'}; ping ${p.map((x) => `${x} ${alive(x) ? 'RUNNING' : 'gone'}`).join(', ')}`); }
      for (const l of logText().slice(mark0).split(/\r?\n/).filter((x) => /pat|job|deskjob/i.test(x)).slice(0, 6)) console.log(`  log: ${l.slice(0, 200)}`);
    }
  } else {
    const m = await turn('Reply with the one word pong and nothing else.', /pong/i);
    console.log(`message: ${m.sent}, answered ${m.ok ? `in ${m.took}` : 'NO'}`);
    // Stop of a running turn.
    let s = await session(); let from = transcript(s).length;
    await chat('Use the Bash tool to run: sleep 30. Then reply with the one word done.');
    await until(() => /"name":"Bash"/.test(transcript(s).slice(from)) || null, 30_000, 300); await sleep(1500);
    t = now();
    const st = await j('/api/floor/interrupt', { channel: CH, agent: A });
    const ended = await until(() => /interrupted/i.test(transcript(s).slice(from)) || null, 30_000, 100);
    console.log(`Stop of a turn: ${st.error ? JSON.stringify(st) : 'ok'}; "interrupted" in the transcript after ${ended ? secs(t) : 'NEVER (30 s)'}`);
    // Stop of a leftover: the host killed mid-turn, the next run takes the desk up by pid, Stop ends it (endLeftover awaits endDesk).
    await sleep(2000);
    s = await session(); from = transcript(s).length;
    await chat('Use the Bash tool to run: sleep 40. Then reply with the one word done.');
    await until(() => /"name":"Bash"/.test(transcript(s).slice(from)) || null, 30_000, 300); await sleep(1500);
    const before = deskPids().at(-1);
    host.kill(); await sleep(2000);
    const mark0 = logText().length;
    host = startHost();
    const taken = await until(() => new RegExp(`pat: its Claude Code \\(pid ${before}\\) was left running`).test(logText().slice(mark0)) || null, 30_000);
    console.log(`host killed mid-turn: desk pid ${before} ${alive(before) ? 'still running' : 'GONE'}; taken up by the next run: ${taken ? 'yes' : 'NO'}`);
    t = now();
    const st2 = await j('/api/floor/interrupt', { channel: CH, agent: A });
    const said2 = await until(() => /stopped the Claude Code an earlier run/.test(logText().slice(mark0)) || null, 40_000, 100);
    const tSaid = secs(t);
    const dead = await until(() => !alive(before) || null, 40_000, 100);
    console.log(`Stop of the leftover: ${st2.error ? JSON.stringify(st2) : 'ok'}; pid ${before} gone after ${dead ? secs(t) : 'NEVER (40 s)'}; the host's "stopped …" line after ${said2 ? tSaid : 'NEVER'}`);
    await sleep(3000);
    const again = await turn('Reply with the one word pong and nothing else.', /pong/i);
    console.log(`a message after it: answered ${again.ok ? `in ${again.took}` : 'NO'}`);
    // Leave.
    const lp = deskPids().at(-1);
    t = now();
    const lv = await j('/api/floor/desk/leave', { channel: CH, agent: A });
    const gone = await until(async () => { const d = await desk(); return !d?.hosted || d.hosted.held !== 'floor' ? true : null; }, 40_000, 100);
    console.log(`Leave: ${lv.error ? JSON.stringify(lv) : 'ok'}; desk off the floor after ${gone ? secs(t) : 'NEVER'}; pid ${lp} ${alive(lp) ? 'running' : 'gone'}`);
  }
  for (const l of logText().split(/\r?\n/).filter((x) => /job of its own|PowerShell|deskjob/i.test(x)).slice(0, 4)) console.log(`host log: ${l.slice(0, 260)}`);
} catch (e) { console.log(`probe stopped: ${e.message}`); }
finally {
  for (const p of mine) { if (alive(p)) { try { process.kill(p); } catch {} } }
  if (mine.size) console.log(`ended my pings: ${[...mine].join(', ')}`);
  if (host) { try { host.send({ type: 'stop' }); } catch {} await sleep(4000); try { host.kill(); } catch {} }
  for (const p of deskPids()) if (alive(p)) { console.log(`desk pid ${p} still running after the host stopped: ending it (mine)`); try { execFileSync('taskkill', ['/PID', String(p), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {} }
  try { board.kill(); } catch {}
  await sleep(500);
  try { closeSync(out); closeSync(hout); } catch {}
  let gone = false;
  for (let i = 0; i < 20 && !gone && !process.env.Q_KEEP; i++) { try { rmSync(ST, { recursive: true, force: true }); gone = true; } catch { await sleep(500); } }
  let cj = 'none';
  try {
    const before = statSync(CJ).mtimeMs, raw = readFileSync(CJ, 'utf8'), json = JSON.parse(raw);
    const ours = Object.keys(json.projects ?? {}).filter((k) => isOurs(k) && !hadEntries.has(k));
    if (ours.length) {
      for (const k of ours) delete json.projects[k];
      if (statSync(CJ).mtimeMs !== before || readFileSync(CJ, 'utf8') !== raw) cj = 'changed meanwhile, not written';
      else { const { writeJson } = await import(pathToFileURL(resolve('host/mcp.js')).href); writeJson(CJ, json, raw); cj = `removed ${ours.length}`; }
    }
  } catch (e) { cj = `not read (${e.code ?? e.message})`; }
  const dirs = projectDirs().filter((d) => !hadDirs.has(d));
  for (const d of dirs) rmSync(join(projectsDir, d), { recursive: true, force: true });
  console.log(`clean-up: ${ST} ${gone ? 'removed' : 'NOT removed'}; ~/.claude.json entry: ${cj}; ~/.claude/projects: ${dirs.length ? `removed ${dirs.length}` : 'none'}`);
}
