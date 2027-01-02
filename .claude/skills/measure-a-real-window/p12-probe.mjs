// P12 on a real Claude Code (0.19.9): after Start new (POST /api/floor/reopen,
// session_id null), does the desk's session carry its model and effort on
// /api/floor before anybody speaks? One desk on a scratch board with this
// tree's host, nothing sent to it. From the repo's root:
//   node .claude/skills/measure-a-real-window/p12-probe.mjs [port]
// About a minute, nothing on screen. core-windows, 2026-12-20.
// P12_KILL=1 kills the host outright after that and starts it again.
// P12_CLAUDE=<a claude.cmd> runs the host's Claude Code through it
// (ORCH_HOST_CLAUDE); P12_SAY=1 sends the desk one message and waits for its
// answer before Start new. At the end it removes what it made: its folder,
// its folder's entry in ~/.claude.json (only if it was not there before, and
// only if the file is unchanged since it was read) and its ~/.claude/projects
// folder (only if it was not there before).
import { spawn, fork, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync, openSync, closeSync, realpathSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const PORT = Number(process.argv[2] ?? 8995), B = `http://127.0.0.1:${PORT}`, H = 'p12-probe', CH = 'probe', A = 'pat';
const ST = join(realpathSync(tmpdir()), 'p12-probe'); rmSync(ST, { recursive: true, force: true });
const folder = join(ST, 'folders', A);
// What Claude Code keys this folder by, in ~/.claude.json and ~/.claude/projects.
const CJ = join(homedir(), '.claude.json');
const isOurs = (k) => resolve(k).toLowerCase() === resolve(folder).toLowerCase();
const projectsDir = join(homedir(), '.claude', 'projects');
const munged = folder.replace(/[^A-Za-z0-9]/g, '-');
const projectDirs = () => { try { return readdirSync(projectsDir).filter((n) => n.toLowerCase() === munged.toLowerCase()); } catch { return []; } };
const entries = () => { try { return Object.keys(JSON.parse(readFileSync(CJ, 'utf8')).projects ?? {}).filter(isOurs); } catch { return []; } };
const hadEntries = new Set(entries()), hadDirs = new Set(projectDirs());
mkdirSync(join(folder, '.claude'), { recursive: true });
writeFileSync(join(folder, '.claude', 'settings.json'), '{"model":"haiku"}\n');
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE)/.test(k)));
env.ORCH_ADDONS_LIST = process.env.ORCH_ADDONS_LIST || 'off'; // never the public list
const KEY = randomBytes(16).toString('hex'), LOG = join(ST, 'host.log');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (p, b) => { const r = await fetch(B + p, { method: b === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: b === undefined ? undefined : JSON.stringify(b) }); const x = await r.json().catch(() => ({})); return Array.isArray(x) ? x : { status: r.status, ...x }; };
const until = async (fn, ms = 60_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(250); } };
const desk = async () => ((await j('/api/floor')).channels?.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === A);
const look = async () => { const d = await desk(); return { session: d?.hosted?.session_id ?? null, model: d?.session?.model ?? null, effort: d?.session?.effort ?? null, window: d?.hosted?.window_id ?? d?.hosted?.window ?? null }; };
const pidOf = (w) => Number(String(w ?? '').match(/proc:(\d+)/)?.[1] ?? 0) || null;
const rosterFile = (pid) => join(homedir(), '.claude', 'sessions', `${pid}.json`);
const roster = (pid) => { try { return JSON.parse(readFileSync(rosterFile(pid), 'utf8')); } catch { return null; } };
const which = (() => { try { return execFileSync('where.exe', ['claude'], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/); } catch { return []; } })();
const version = execFileSync(process.platform === 'win32' ? join(homedir(), '.local', 'bin', 'claude.exe') : 'claude', ['--version'], { encoding: 'utf8', windowsHide: true }).trim();
console.log(`p12-probe: ${version}, ${process.platform}, claude on PATH: ${which.join(' | ') || 'none'}, board :${PORT}, ${ST}`);
const out = openSync(join(ST, 'board.log'), 'a'), hout = openSync(LOG, 'a');
const board = spawn(process.execPath, ['src/server.js'], { env: { ...env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: join(ST, 'board.db'), ORCH_AUTH_TOKEN: KEY }, stdio: ['ignore', out, out], windowsHide: true });
let host = null;
// The floor names no pid (hosted.held_pid is an outside holder's), so the desk's is the host's own line.
const deskPid = () => { try { return Number([...readFileSync(LOG, 'utf8').matchAll(/pat: Claude Code started \(pid (\d+)\)/g)].pop()?.[1]) || null; } catch { return null; } };
const reading = async (label, t0) => { const l = await look(); const pid = deskPid(); const r = pid ? roster(pid) : null; console.log(`  ${label} (+${Math.round((Date.now() - t0) / 100) / 10} s): session ${l.session}, model ${l.model}, effort ${l.effort}, pid ${pid}, sessions/${pid}.json ${r ? `names ${r.sessionId}` : existsSync(rosterFile(pid)) ? 'unreadable' : 'absent'}`); return l; };
try {
  if (!await until(async () => { try { return (await fetch(`${B}/health`)).ok; } catch { return false; } }, 10_000)) throw new Error('no board');
  const startHost = () => fork('host/index.js', [], { env: { ...env, ORCH_AUTH_TOKEN: KEY, ORCH_URL: B, ORCH_HOST_ID: H, ORCH_HOST_NAME: H, ORCH_HOST_ROOTS: join(ST, 'folders'), ORCH_HOST_CONFIG: join(ST, 'host.json'), ...(process.env.P12_CLAUDE ? { ORCH_HOST_CLAUDE: process.env.P12_CLAUDE } : {}), ORCH_CLAUDE_VERSION_FILE: join(ST, 'claude-version.json'), ORCH_CANARY: 'off', ORCH_TMUX: join(ST, 'no-tmux') }, stdio: ['ignore', hout, hout, 'ipc'], windowsHide: true });
  host = startHost();
  await until(async () => (await j('/api/floor')).hosts?.some((h) => h.host_id === H), 20_000);
  await j('/api/floor/browse', { host_id: H, path: join(ST, 'folders') }); await sleep(1500);
  const t = await j('/api/floor/desk', { host_id: H, path: folder, channel: CH, agent: A });
  const seated = await until(async () => { const d = await desk(); return d?.hosted?.held === 'floor' && d?.hosted?.session_id && !String(d.hosted.session_id).startsWith('host:') ? d : null; }, 60_000);
  console.log(`seated: ${t.ok ? 'ok' : JSON.stringify(t)}; ${seated ? 'its Claude Code runs' : 'NOT running'}`);
  const t1 = Date.now();
  for (const at of [1000, 5000, 15000]) { await sleep(at - (Date.now() - t1)); await reading(`seat, nothing sent`, t1); }
  if (process.env.P12_SAY) {
    const s = (await look()).session;
    const said = await j('/api/floor/chat', { channel: CH, agent: A, text: 'Reply with the one word pong and nothing else.' });
    const t3 = Date.now();
    const answer = await until(() => { for (const d of projectDirs()) { try { const lines = readFileSync(join(projectsDir, d, `${s}.jsonl`), 'utf8').split('\n'); if (lines.some((l) => /"type":"assistant"/.test(l) && /pong/i.test(l))) return true; } catch { /* not yet */ } } return null; }, 90_000);
    console.log(`message: ${said.ok === false || said.error ? JSON.stringify(said) : 'sent'}; answer in the transcript: ${answer ? `yes (+${Math.round((Date.now() - t3) / 100) / 10} s)` : 'NO'}`);
  }
  if (process.env.P12_KILL) {
    // The host killed outright (TerminateProcess), as Task Manager or a
    // crash ends it: the desk's Claude Code is to finish and be taken up by
    // the next run, as on a native install (0.19.7).
    // Mid-turn: an idle desk ends with its input, on any install.
    const s = (await look()).session;
    const before = deskPid();
    await j('/api/floor/chat', { channel: CH, agent: A, text: 'Use the Bash tool to run: sleep 15. Then reply with the one word done.' });
    await sleep(4000);
    const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
    host.kill(); await sleep(2000);
    const lives = alive(before);
    const mark = readFileSync(LOG, 'utf8').length;
    host = startHost();
    const taken = await until(() => new RegExp(`pat: its Claude Code \\(pid ${before}\\) was left running`).test(readFileSync(LOG, 'utf8').slice(mark)) || null, 30_000);
    const done = await until(() => { for (const d of projectDirs()) { try { if (readFileSync(join(projectsDir, d, `${s}.jsonl`), 'utf8').split('\n').some((l) => /"type":"assistant"/.test(l) && /\bdone\b/i.test(l))) return true; } catch { /* not yet */ } } return null; }, 60_000);
    const back = await until(async () => { const d = await desk(); return d?.hosted?.held === 'floor' ? d : null; }, 60_000);
    console.log(`host killed mid-turn: desk pid ${before} ${lives ? 'still running' : 'GONE'}; the next run took it up by that pid: ${taken ? 'yes' : 'NO'}; its turn finished ("done" in the transcript): ${done ? 'yes' : 'NO'}; the desk held: floor after: ${back ? 'yes' : 'NO'}`);
  }
  const was = (await look()).session;
  console.log('Start new (POST /api/floor/reopen, session_id null)');
  const r = await j('/api/floor/reopen', { channel: CH, agent: A, session_id: null });
  const t2 = Date.now();
  console.log(`  answer: ${JSON.stringify(r)}`);
  for (const at of [1000, 5000, 15000]) { await sleep(at - (Date.now() - t2)); const l = await reading(`after Start new`, t2); if (at === 15000) console.log(`  new conversation: ${l.session && l.session !== was ? 'yes' : 'NO'}; model and effort before any message: ${l.model && l.effort ? 'BOTH' : l.model || l.effort ? 'ONE' : 'NEITHER'}`); }
  const lines = readFileSync(LOG, 'utf8').split(/\r?\n/).filter((x) => /pat|conversation|get_settings|no conversation id/i.test(x)).slice(-12);
  console.log('host log (pat):'); for (const x of lines) console.log(`  ${x.slice(0, 220)}`);
} finally {
  if (host) { try { host.send({ type: 'stop' }); } catch {} await sleep(4000); try { host.kill(); } catch {} }
  try { board.kill(); } catch {}
  await sleep(500);
  try { closeSync(out); closeSync(hout); } catch {}
  // Its folder: a moment for the desk's Claude Code to let go of it.
  let gone = false;
  for (let i = 0; i < 20 && !gone && !process.env.P12_KEEP; i++) { try { rmSync(ST, { recursive: true, force: true }); gone = true; } catch { await sleep(500); } }
  // Its ~/.claude.json entry, written as the host writes it (writeJson keeps
  // the file's mode and a link), and only if nothing changed it meanwhile.
  let cj = 'none';
  try {
    const before = statSync(CJ).mtimeMs, raw = readFileSync(CJ, 'utf8'), json = JSON.parse(raw);
    const mine = Object.keys(json.projects ?? {}).filter((k) => isOurs(k) && !hadEntries.has(k));
    if (mine.length) {
      for (const k of mine) delete json.projects[k];
      if (statSync(CJ).mtimeMs !== before || readFileSync(CJ, 'utf8') !== raw) cj = 'changed meanwhile, not written';
      else { const { writeJson } = await import(pathToFileURL(resolve('host/mcp.js')).href); writeJson(CJ, json, raw); cj = `removed ${mine.length}`; }
    }
  } catch (e) { cj = `not read (${e.code ?? e.message})`; }
  const dirs = projectDirs().filter((d) => !hadDirs.has(d));
  for (const d of dirs) rmSync(join(projectsDir, d), { recursive: true, force: true });
  console.log(`clean-up: ${ST} ${gone ? 'removed' : 'NOT removed'}; ~/.claude.json entry: ${cj}; ~/.claude/projects: ${dirs.length ? `removed ${dirs.join(', ')}` : 'none'}`);
}
