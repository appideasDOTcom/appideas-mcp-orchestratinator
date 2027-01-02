// 0.19.3 (core PR #17's note) on the real page: a conversation opened to read
// never stands at "turns so far" for ever. The first page arrives and then
// nothing: the panel says what arrived, keeps it on screen, and Try again
// asks from the start. A board that is restarted in the middle (it holds the
// pages in memory) is said the same way; pages that keep coming, however
// slowly, are not cut off. The host is this script, over the host's own API.
//
//   node --experimental-websocket check-reading.mjs <dir> [boardPort=8929] [cdpPort=9279] [shots dir]
//
// Refuses a port anything answers on. About a minute and a half.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
await import('../../../src/node-floor.js').catch((e) => { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; });

const [dirArg, bp = '8929', cp = '9279', shotsArg] = process.argv.slice(2);
const DIR = resolve(dirArg ?? '.');
const PORT = Number(bp); const CDP = Number(cp);
process.env.ORCH_CDP_PORT = String(CDP);
const { open, endBrowser } = await import(`${DIR}/.claude/skills/verify-ui-change/drive.mjs`);
const BOARD = `http://localhost:${PORT}`;
const TMP = mkdtempSync(join(tmpdir(), 'check-reading-'));
const SHOTS = shotsArg ? resolve(shotsArg) : TMP;
mkdirSync(SHOTS, { recursive: true });
const protocol = JSON.parse(readFileSync(join(DIR, 'package.json'), 'utf8')).protocol;
const H = { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' };

const taken = async (url) => { try { await fetch(url, { signal: AbortSignal.timeout(800) }); return true; } catch (e) { return e.cause?.code !== 'ECONNREFUSED'; } };
if (await taken(`${BOARD}/health`)) { console.log(`refusing: PORT ${PORT} is taken`); process.exit(2); }
if (await taken(`http://localhost:${CDP}/json/version`)) { console.log(`refusing: CDP ${CDP} is taken`); process.exit(2); }

let pass = 0; let fail = 0;
const ok = (c, m, got) => { if (c) pass++; else fail++; console.log(`${c ? '✓' : '✗'} ${m}${c || got === undefined ? '' : `  — got ${JSON.stringify(got)}`}`); };

let server = null;
async function startServer() {
  server = spawn(process.execPath, ['src/server.js'], { cwd: DIR, env: { ...process.env, ORCH_ADDONS_LIST: process.env.ORCH_ADDONS_LIST || 'off', PORT: String(PORT), DB_PATH: join(TMP, 'b.db'), ORCH_AUTH_TOKEN: 'k' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BOARD}/health`)).ok) return; } catch { /* */ } await sleep(150); }
  throw new Error('server did not start');
}
async function stopServer() { if (!server) return; const s = server; server = null; s.kill('SIGTERM'); await new Promise((r) => (s.exitCode !== null ? r() : s.once('exit', r))); }

const post = (path, body) => fetch(`${BOARD}${path}`, { method: 'POST', headers: H, body: JSON.stringify(body) }).then((r) => r.json());
const register = () => post('/api/host/register', { host_id: 'h1', name: 'Studio Mac', tmux: 'orch', protocol, desks: [{ channel: 'lab', agent: 'bo', cwd: '/repo/bo', window: 'proc:1', scope: 'project', sdk_session_id: 'sess-now' }] });
/** The host's side of one read: the request it was handed. */
async function readWork(timeout = 8000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const w = await fetch(`${BOARD}/api/host/work?host_id=h1&wait=0`, { headers: H }).then((r) => r.json());
    const it = (w.work ?? []).find((x) => x.kind === 'read');
    if (it) return it.payload.request_id;
    await sleep(150);
  }
  return null;
}
const send = (request_id, from, n, done = false) => post('/api/host/events', { host_id: 'h1', events: [{ type: 'transcript', channel: 'lab', agent: 'bo', session_id: 'sess-old', request_id, at: new Date().toISOString(),
  turns: Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `old words ${from + i}`, at: '2026-12-01T10:00:00Z' })), done }] });

let page = null;
try {
  await startServer();
  await register();
  page = await open({ base: BOARD, view: 'floor', floor: 'lab', port: CDP });
  await page.resize(1400, 900);
  await page.waitFor(`!!document.querySelector('#floor-rooms .desk[data-agent="bo"]')`, { timeout: 10_000 });
  const look = () => page.evalJs(`JSON.stringify({ state: document.querySelector('.p-reading-state')?.textContent ?? null,
    failed: document.querySelector('.p-reading')?.classList.contains('failed') ?? null,
    again: !!document.querySelector('#p-read-again') && !document.querySelector('#p-read-again').classList.contains('hidden'),
    turns: document.querySelectorAll('#p-turns .t').length, first: document.querySelector('#p-turns .t')?.textContent ?? '' })`).then(JSON.parse);
  const failedIn = (timeout) => page.waitFor(`document.querySelector('.p-reading')?.classList.contains('failed')`, { timeout }).then(() => true, () => false);
  const read = () => page.evalJs(`window.floorRead('lab', 'bo', 'sess-old', 'an old talk'); 1`);

  console.log('## the first page, then nothing');
  await read();
  let id = await readWork();
  ok(!!id, 'the fixture: the host is asked to read it');
  await send(id, 1, 6);
  await page.waitFor(`document.querySelectorAll('#p-turns .t').length === 6`, { timeout: 5000 });
  let v = await look();
  ok(!v.failed && !v.again, 'while it reads there is no failure and no Try again', v);
  await page.shot(join(SHOTS, 'reading.png')).catch(() => {});
  await sleep(9000);
  ok(!(await look()).failed, '9 s with nothing new is not yet a failure');
  ok(await failedIn(12_000), 'and it does not stand for ever');
  v = await look();
  ok(v.state === 'Only part of it arrived: 6 turns, then nothing for 15 s.' && v.again && v.turns === 6, 'it says what arrived, keeps it on screen, and offers Try again', v);
  await page.shot(join(SHOTS, 'reading-stopped.png')).catch(() => {});

  console.log('## Try again reads it whole, from the start');
  await page.click('#p-read-again');
  const again = await readWork();
  ok(!!again && again !== id, 'the host is asked again, under a new request');
  v = await look();
  ok(v.turns === 0 && !v.failed && !v.again, 'the part that arrived is cleared, so nothing is drawn twice', v);
  await send(id, 1, 6);
  await send(again, 1, 6);
  // Pages that keep coming slowly are not cut off: 10 s apart, 20 s in all.
  await sleep(10_000); await send(again, 7, 3);
  await sleep(10_000); await send(again, 10, 1, true);
  await page.waitFor(`/the whole of it, 10 turns/.test(document.querySelector('.p-reading-state')?.textContent ?? '')`, { timeout: 6000 }).catch(() => {});
  v = await look();
  ok(/the whole of it, 10 turns/.test(v.state) && v.turns === 10 && !v.again, 'pages 10 s apart are read to the end, 10 turns drawn once each', v);

  console.log('## the board restarted in the middle');
  await page.click('[data-act="read-back"]');
  await read();
  id = await readWork();
  await send(id, 1, 4);
  await page.waitFor(`document.querySelectorAll('#p-turns .t').length === 4`, { timeout: 5000 });
  await stopServer(); await sleep(1500); await startServer(); await register();
  ok(await failedIn(25_000), 'a board that came back without the pages is said too');
  v = await look();
  ok(v.state === 'Only part of it arrived: 4 turns, then nothing for 15 s.', 'in the same words: a poll that failed while it was away did not end the reading', v);
  await page.waitFor(`!!document.querySelector('#p-read-again:not(.hidden)')`, { timeout: 2000 }).catch(() => {});
  await page.click('#p-read-again');
  id = await readWork();
  if (id) await send(id, 1, 4, true);
  ok(await page.waitFor(`/the whole of it, 4 turns/.test(document.querySelector('.p-reading-state')?.textContent ?? '')`, { timeout: 8000 }).then(() => true, () => false), 'and Try again reads it whole');

  console.log('## a computer that never answers');
  await page.click('[data-act="read-back"]');
  await read();
  await readWork();
  ok(await failedIn(14_000), 'a host that sends nothing at all is said');
  v = await look();
  ok(v.state === 'The host did not answer in 8 s.' && v.again, 'with Try again beside it', v);
  await page.click('[data-act="read-back"]');
  ok(await page.waitFor(`!!document.querySelector('#p-text')`, { timeout: 4000 }).then(() => true, () => false), 'and Back to live still goes back');
} catch (e) {
  fail++;
  console.log(`✗ the check threw: ${e?.stack ?? e}`);
} finally {
  await page?.close().catch(() => {});
  await stopServer();
  // Its own Chrome, and waited for: left running it holds the port, and the
  // next run (a mutant, a control) is refused.
  await endBrowser?.(CDP); // by its pid: drive.mjs launched it
  for (let i = 0; i < 40 && await taken(`http://localhost:${CDP}/json/version`); i++) await sleep(250);
}
console.log(`${fail ? 'FAIL' : 'PASS'} · ${pass} of ${pass + fail}`);
process.exit(fail ? 1 : 0);
