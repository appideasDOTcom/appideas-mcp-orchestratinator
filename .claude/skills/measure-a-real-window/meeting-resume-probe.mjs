// A recent meeting reopened by POST /api/floor/meeting/resume, on a REAL Claude
// Code (0.19.2, P13): two desks on haiku on a scratch board with this tree's
// host. meeting-resume-probe.sh runs it on a Mac; on Windows, from the repo's
// root: node .claude/skills/measure-a-real-window/meeting-resume-probe.mjs [port].
// About 4 minutes of haiku, nothing on screen. core-windows wrote it and ran
// it first on Windows (2026-12-13, 2.1.346, every row green, before the busy
// and second-session parts were added here).
import { fork, execFileSync, spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync, existsSync, renameSync, openSync, realpathSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { transcriptPath, canonical } from '../../../host/claude.js';
const PORT = Number(process.argv[2] ?? 8994), B = `http://127.0.0.1:${PORT}`, H = 'resume-probe', CH = 'probe';
const ST = join(realpathSync(tmpdir()), 'meeting-resume-probe'); rmSync(ST, { recursive: true, force: true });
const dir = (a) => join(ST, 'folders', a), names = ['ann', 'ben'];
for (const a of names) { mkdirSync(join(dir(a), '.claude'), { recursive: true }); writeFileSync(join(dir(a), '.claude', 'settings.json'), '{"model":"haiku"}\n'); }
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE)/.test(k)));
env.ORCH_ADDONS_LIST = process.env.ORCH_ADDONS_LIST || 'off'; // never the public list
const KEY = randomBytes(16).toString('hex'), LOG = join(ST, 'host.log');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (p, b) => { const r = await fetch(B + p, b === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); const x = await r.json().catch(() => ({})); return Array.isArray(x) ? x : { status: r.status, ...x }; };
const until = async (fn, ms = 90_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(300); } };
let fails = 0; const row = (ok, what, saw = '') => { if (!ok) fails++; console.log(`  ${ok ? '✓' : '✗'} ${what}${saw ? `  — ${String(saw).slice(0, 300)}` : ''}`); return ok; };
const desk = async (a) => ((await j('/api/floor')).channels?.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === a);
const sid = async (a) => (await desk(a))?.hosted?.session_id ?? null;
const turns = async (a) => (await j(`/api/floor/turns?channel=${CH}&agent=${a}&limit=500`)).rows ?? [];
// The board's notices to an agent are served on no route a person reads
// (0.19.11, #14333), so that ann was told is read off this board's own
// database, read-only.
const { createRequire } = await import('node:module');
const Database = createRequire(join(process.cwd(), 'package.json'))('better-sqlite3');
const toldRoom = (a) => { const db = new Database(join(ST, 'board.db'), { readonly: true }); try { return !!db.prepare(`SELECT 1 FROM turns WHERE channel = ? AND agent = ? AND role = 'context' AND tool_name = 'meeting-room' LIMIT 1`).get(CH, a); } finally { db.close(); } };
const top = async (a) => Math.max(0, ...(await turns(a)).map((t) => t.id));
const pid = async (a) => (String((await desk(a))?.hosted?.window ?? '').match(/\d+/) ?? [null])[0] ?? rosterPid(await sid(a));
const roster = () => readdirSync(join(homedir(), '.claude', 'sessions')).filter((f) => f.endsWith('.json')).map((f) => { try { return JSON.parse(readFileSync(join(homedir(), '.claude', 'sessions', f), 'utf8')); } catch { return {}; } });
const rosterPid = (s) => roster().filter((r) => r.sessionId === s).map((r) => r.pid).join(',');
const inFolder = (a) => roster().filter((r) => r.cwd && canonical(r.cwd) === canonical(dir(a))).length;
const ask = async (a, text, want) => { const m = await top(a); const r = await j('/api/floor/chat', { channel: CH, agent: a, text }); if (!r.ok) return `refused ${JSON.stringify(r)}`; const t = await until(async () => (await turns(a)).find((x) => x.id > m && x.role === 'assistant' && want.test(x.text ?? ''))); await until(async () => !(await desk(a))?.working, 30_000); return t ? true : JSON.stringify((await turns(a)).filter((x) => x.id > m).map((x) => [x.role, (x.text ?? '').slice(0, 80)])); };
const room = async (id) => (await j('/api/floor')).meetings?.find((m) => m.id === id);
const fresh = async (a) => { const was = await sid(a); const r = await j('/api/floor/desks/new', { channel: CH, agents: [a] }); const now = await until(async () => { const s = await sid(a); return s && s !== was && !String(s).startsWith('host:') ? s : null; }, 40_000); return now ?? `no new session: ${JSON.stringify(r)}`; };
const version = execFileSync(process.platform === 'win32' ? join(homedir(), '.local', 'bin', 'claude.exe') : 'claude', ['--version'], { encoding: 'utf8', windowsHide: true }).trim();
console.log(`meeting-resume-probe: ${version}, ${process.platform}, board :${PORT}, ${ST}`);
const out = openSync(join(ST, 'board.log'), 'a'), hout = openSync(LOG, 'a');
const board = spawn(process.execPath, ['src/server.js'], { env: { ...env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: join(ST, 'board.db'), ORCH_AUTH_TOKEN: KEY }, stdio: ['ignore', out, out], windowsHide: true });
let host = null;
try {
  if (!row(await until(async () => { try { return (await fetch(`${B}/health`)).ok; } catch { return false; } }, 10_000), 'the board is up')) throw new Error('no board');
  host = fork('host/index.js', [], { env: { ...env, ORCH_AUTH_TOKEN: KEY, ORCH_URL: B, ORCH_HOST_ID: H, ORCH_HOST_NAME: H, ORCH_HOST_ROOTS: join(ST, 'folders'), ORCH_HOST_CONFIG: join(ST, 'host.json'), ORCH_CANARY: 'off', ORCH_TMUX: join(ST, 'no-tmux') }, stdio: ['ignore', hout, hout, 'ipc'], windowsHide: true });
  await until(async () => (await j('/api/floor')).hosts?.some((h) => h.host_id === H), 20_000);
  await j('/api/floor/browse', { host_id: H, path: join(ST, 'folders') }); await sleep(1500);
  for (const a of names) { const t = await j('/api/floor/desk', { host_id: H, path: dir(a), channel: CH, agent: a }); row(t.ok === true && await until(async () => (await desk(a))?.hosted?.held === 'floor', 40_000), `${a} is seated and its Claude Code runs`, t.ok ? '' : JSON.stringify(t)); }
  row((await ask('ann', 'Remember this word: PELICAN. Reply with exactly: NOTED', /NOTED|PELICAN/)) === true, 'ann learns a word');
  row((await ask('ben', 'Reply with exactly: HELLO', /HELLO/)) === true, 'ben speaks');
  const A = await sid('ann'), BEN = await sid('ben'), benPid = rosterPid(BEN);

  console.log('a meeting, ended; ann goes on to another conversation');
  const made = await j('/api/floor/meeting', { channel: CH, agents: names, hold: true }); const id = made.id ?? made.room?.id;
  row(!!id, 'the meeting is made', JSON.stringify(made).slice(0, 120));
  await sleep(3000); /* since 0.20.7 the room's notice rides ann's next message (OR-222): nothing is filed to wait for */ await until(async () => !(await desk('ann'))?.working && !(await desk('ben'))?.working, 40_000);
  await j('/api/floor/meeting/end', { id, final: true });
  await sleep(6000); await until(async () => !(await desk('ann'))?.working && !(await desk('ben'))?.working, 40_000);
  row((await ask('ann', 'Reply with exactly: STILL-A', /STILL-A/)) === true && await sid('ann') === A, 'ended, ann is on the same conversation');
  const C = await fresh('ann'); row(/^[0-9a-f-]{36}$/.test(C) && C !== A, 'ann starts a new one', `${A} → ${C}`);
  row((await ask('ann', 'Reply with exactly: OTHER-TALK', /OTHER-TALK/)) === true, 'and speaks in it');

  console.log('the meeting resumed');
  const list = (await j('/api/floor/meetings')).rows?.find((r) => r.id === id);
  row(list?.resume?.ok === true, 'the list says both can come back', JSON.stringify(list?.resume));
  const t0 = Date.now(); const r1 = await j('/api/floor/meeting/resume', { id });
  row(r1.ok && r1.results?.find((x) => x.agent === 'ann')?.state === 'reopening' && r1.results?.find((x) => x.agent === 'ben')?.state === 'joined', 'answered: ann reopening, ben joined', JSON.stringify(r1.results ?? r1));
  const st = (await room(id))?.members?.find((m) => m.agent === 'ann'); row(st?.starting === true, 'ann reads as starting', JSON.stringify(st));
  const back = await until(async () => await sid('ann') === A && (await room(id))?.members?.find((m) => m.agent === 'ann')?.starting === false, 60_000);
  row(back, 'ann is back on the meeting\'s conversation, and no longer starting', `${Date.now() - t0} ms`);
  row(rosterPid(BEN) === benPid && !!benPid, 'ben\'s Claude Code was not touched', `pid ${benPid} → ${rosterPid(BEN)}`);
  await sleep(4000); await until(async () => !(await desk('ann'))?.working, 40_000);
  row((await ask('ann', 'What was the word I asked you to remember? Reply with the word alone.', /PELICAN/)) === true, 'and it is really that conversation: it knows the word');
  row(inFolder('ann') === 1 && !rosterPid(C), 'one Claude Code in ann\'s folder, none left on the other conversation', `${inFolder('ann')} in folder; on the other: ${rosterPid(C) || 'none'}`);

  console.log('ended again; ann is in the middle of a turn elsewhere when it is resumed');
  await until(async () => !(await desk('ben'))?.working, 40_000); await j('/api/floor/meeting/end', { id, final: true });
  await sleep(6000); await until(async () => !(await desk('ann'))?.working && !(await desk('ben'))?.working, 40_000);
  const W = await fresh('ann'); row(/^[0-9a-f-]{36}$/.test(W) && W !== A, 'ann starts another', W);
  const before = await top('ann');
  await j('/api/floor/chat', { channel: CH, agent: 'ann', text: 'Count from 1 to 400 in words, one number a line, with no tools. After the last, write FINISHED-COUNTING.' });
  row(await until(async () => (await desk('ann'))?.working, 20_000), 'the fixture: she is working');
  const rb = await j('/api/floor/meeting/resume', { id }); const ab = rb.results?.find((x) => x.agent === 'ann');
  row(rb.ok && ab?.ok === false && ab.code === 'working' && ab.gone === false, 'ann is said to be working, and ben is back', JSON.stringify(rb.results ?? rb));
  row((await room(id))?.members?.find((m) => m.agent === 'ann')?.absent === true, 'she is kept for the next time, absent');
  row(await until(async () => (await turns('ann')).some((t) => t.id > before && t.role === 'assistant' && /FINISHED-COUNTING/.test(t.text ?? '')), 180_000) && await sid('ann') === W, 'and her turn was not cut off: it finished, on the conversation she was on');

  console.log('a second session: ben in two meetings, the second one ended and resumed');
  const m2nd = await j('/api/floor/meeting', { channel: CH, agents: ['ben'], hold: true, second: true }); const id2 = m2nd.room?.id; const b2 = m2nd.second?.[0]?.agent;
  row(!!id2 && b2 === 'ben-2', 'ben-2 is made for it', JSON.stringify(m2nd.second ?? m2nd));
  row(await until(async () => (await room(id2))?.members?.find((m) => m.agent === 'ben-2')?.starting === false, 60_000), 'and starts');
  row((await ask('ben-2', 'Remember this word: OTTER. Reply with exactly: GOT-IT', /GOT-IT|OTTER/)) === true, 'ben-2 learns a word');
  const S2 = await sid('ben-2'); await j('/api/floor/meeting/end', { id: id2, final: true });
  row(await until(async () => !(await desk('ben-2')), 120_000), 'its meeting ended, ben-2 closes and leaves');
  const r3 = await j('/api/floor/meeting/resume', { id: id2 });
  row(r3.ok && r3.results?.[0]?.state === 'second', 'resumed: it is started again', JSON.stringify(r3.results ?? r3));
  row(await until(async () => (await room(id2))?.members?.find((m) => m.agent === 'ben-2')?.starting === false, 60_000) && await until(async () => await sid('ben-2') === S2, 30_000), 'on the conversation it had', `${S2} → ${await sid('ben-2')}`);
  row((await ask('ben-2', 'What was the word I asked you to remember? Reply with the word alone.', /OTTER/)) === true, 'and it knows the word');
  await j('/api/floor/meeting/end', { id: id2, final: true });

  console.log('ended again; ann goes on, and the meeting\'s conversation is moved away');
  await until(async () => !(await desk('ben'))?.working, 40_000); await j('/api/floor/meeting/end', { id, final: true });
  await sleep(6000); await until(async () => !(await desk('ann'))?.working && !(await desk('ben'))?.working, 40_000);
  const D = await fresh('ann'); row(/^[0-9a-f-]{36}$/.test(D) && D !== A, 'ann starts another', D);
  row((await ask('ann', 'Remember this word: WALNUT. Reply with exactly: KEPT', /KEPT/)) === true, 'and speaks in it');
  const file = transcriptPath(canonical(dir('ann')), A); row(existsSync(file), 'the meeting\'s transcript is on disk', file); renameSync(file, join(ST, 'moved.jsonl'));
  const mark = await top('ann'), dPid = rosterPid(D);
  const r2 = await j('/api/floor/meeting/resume', { id }); row(r2.ok && r2.results?.find((x) => x.agent === 'ann')?.state === 'reopening', 'the resume is taken', JSON.stringify(r2.results ?? r2));
  const err = await until(async () => (await turns('ann')).find((t) => t.id > mark && t.role === 'error'), 40_000);
  row(err?.code === 'conversation_gone', 'ann\'s desk says conversation_gone', JSON.stringify(err && { code: err.code, text: err.text, passing: err.passing }));
  await sleep(6000);
  row(await sid('ann') === D && rosterPid(D) === dPid && !!dPid, 'ann is left on what it had, its Claude Code not restarted', `on ${await sid('ann')}, pid ${dPid} → ${rosterPid(D)}`);
  const n = (await j(`/api/floor/meeting/turns?id=${id}`)).notes?.filter((x) => x.code === 'not_resumed' || x.kind === 'not_resumed') ?? [];
  row(n.length === 1, 'the meeting notes not_resumed', JSON.stringify(n));
  const m2 = await room(id); row(!!m2 && !m2.members?.some((m) => m.agent === 'ann') && m2.members?.some((m) => m.agent === 'ben'), 'the meeting runs with ben, and ann is out of it', JSON.stringify(m2?.members?.map((m) => m.agent)));
  row((await desk('ann'))?.awaiting_kind == null && (await desk('ann'))?.session?.awaiting_kind == null, 'ann does not stand as an error');
  row((await ask('ann', 'What was the word I asked you to remember? Reply with the word alone.', /WALNUT/)) === true, 'and goes on in its own conversation');
} catch (e) { row(false, 'the probe stopped', e.stack); } finally {
  for (const a of names) await j('/api/floor/desk/leave', { channel: CH, agent: a }).catch(() => {});
  await sleep(5000);
  if (host?.connected) { host.send({ type: 'stop' }); await Promise.race([new Promise((r) => host.once('exit', r)), sleep(30_000)]); }
  console.log(`  (host ended: ${host?.exitCode ?? host?.signalCode}; Claude Codes left in the folders: ${names.map(inFolder).join(', ')})`);
  board.kill(); await sleep(500);
}
console.log(fails ? `RED: ${fails}` : 'every row green'); process.exit(fails ? 1 : 0);
