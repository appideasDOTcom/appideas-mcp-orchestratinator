// 0.19.3, beside check-rebuilt.mjs: the windows a floor has open when its
// board comes back as another build. A meeting room's window and a detached
// chat reload by themselves too; the meeting does not end and keeps its
// agents, and words typed and left in either box are still there.
//
//   node --experimental-websocket check-rebuilt-windows.mjs <dir> [boardPort=8930] [cdpPort=9280] [shots dir]
//
//   ORCH_AS_APP=1 node … : the room's window is the desktop app's (its user
// agent), whose close makes a meeting standing. A reload of the page's own
// must not: an app does not reopen a standing room after a quit.
//
// seed-meeting.mjs is the host. Refuses a port anything answers on. About three and a
// half minutes: a window left with its cursor in the chat box waits two.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import Database from 'better-sqlite3';
await import('../../../src/node-floor.js').catch((e) => { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; });

const [dirArg, bp = '8930', cp = '9280', shotsArg] = process.argv.slice(2);
const DIR = resolve(dirArg ?? '.');
const AS_APP = process.env.ORCH_AS_APP === '1';
const PORT = Number(bp); const CDP = Number(cp);
process.env.ORCH_CDP_PORT = String(CDP);
process.env.ORCH_CHROME_ARGS = '--disable-popup-blocking';
const { open, attach, endBrowser } = await import(`${DIR}/.claude/skills/verify-ui-change/drive.mjs`);
const BOARD = `http://localhost:${PORT}`;
const TMP = mkdtempSync(join(tmpdir(), 'check-rebuilt-win-'));
const SHOTS = shotsArg ? resolve(shotsArg) : TMP;
mkdirSync(SHOTS, { recursive: true });

const taken = async (url) => { try { await fetch(url, { signal: AbortSignal.timeout(800) }); return true; } catch (e) { return e.cause?.code !== 'ECONNREFUSED'; } };
if (await taken(`${BOARD}/health`)) { console.log(`refusing: PORT ${PORT} is taken`); process.exit(2); }
if (await taken(`http://localhost:${CDP}/json/version`)) { console.log(`refusing: CDP ${CDP} is taken`); process.exit(2); }

let pass = 0; let fail = 0;
const ok = (c, m, got) => { if (c) pass++; else fail++; console.log(`${c ? '✓' : '✗'} ${m}${c || got === undefined ? '' : `  — got ${JSON.stringify(got)}`}`); };

let server = null; let seed = null;
async function startServer(commit) {
  server = spawn(process.execPath, ['src/server.js'], { cwd: DIR, env: { ...process.env, ORCH_ADDONS_LIST: process.env.ORCH_ADDONS_LIST || 'off', PORT: String(PORT), DB_PATH: join(TMP, 'r.db'), ORCH_AUTH_TOKEN: 'k', ORCH_BUILD_COMMIT: commit }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BOARD}/health`)).ok) return; } catch { /* */ } await sleep(150); }
  throw new Error('server did not start');
}
async function stopServer() { if (!server) return; const s = server; server = null; s.kill('SIGTERM'); await new Promise((r) => (s.exitCode !== null ? r() : s.once('exit', r))); }
const startSeed = () => { seed = spawn(process.execPath, ['.claude/skills/verify-ui-change/seed-meeting.mjs', BOARD, '--db', join(TMP, 'r.db'), '--ctl', join(TMP, 'ctl.json'), '--more'], { cwd: DIR, stdio: 'ignore' }); };
const meetingRow = async (id) => (await (await fetch(`${BOARD}/api/floor/meetings`)).json()).rows.find((r) => r.id === id) ?? null;
const floorNow = async (id) => { const f = await (await fetch(`${BOARD}/api/floor`)).json(); const m = f.meetings.find((x) => x.id === id); return m ? { standing: m.standing, held: m.held, next_launch: f.meetings_held.some((x) => x.id === id) } : null; };
const type = (page, sel, text) => page.evalJs(`(() => { const t = document.querySelector('${sel}'); t.value = ${JSON.stringify(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); t.blur(); return 1; })()`);
const reloaded = (page, timeout) => page.waitFor(`window.__mark === undefined && document.readyState === 'complete'`, { timeout }).then(() => true, () => false);

let floor = null;
try {
  writeFileSync(join(TMP, 'ctl.json'), '{}');
  await startServer('1'.repeat(40));
  startSeed();
  floor = await open({ base: BOARD, view: 'floor', floor: 'lab', port: CDP });
  await floor.resize(1280, 1500);
  await floor.waitFor(`document.querySelectorAll('svg.room[data-channel="lab"] .desk').length === 9`, { timeout: 15_000 });
  await floor.click('svg.room[data-channel="lab"] [data-act="select-room"]');
  await floor.waitFor(`!!document.querySelector('svg.room.selecting')`);
  for (const a of ['bo', 'cy']) { await floor.click(`svg.room.selecting .desk[data-agent="${a}"] .deskHit`); await sleep(150); }
  await floor.waitFor(`document.querySelector('svg.room.selecting [data-act="sel-meeting"]')?.getAttribute('aria-disabled') === 'false'`);
  await floor.press('svg.room.selecting [data-act="sel-meeting"]');
  const room = await attach((u) => u.includes('meeting='));
  await room.waitFor(`document.querySelectorAll('.m-part').length === 2 && /[?&]meeting=\\d+$/.test(location.search)`, { timeout: 15_000 });
  const id = Number(new URLSearchParams(await room.evalJs('location.search')).get('meeting'));
  if (AS_APP) {
    await room.beforeLoad(`Object.defineProperty(navigator, 'userAgent', { value: navigator.userAgent + ' Electron/45.2.3 OrchestratinatorDesktop/0.19.3', configurable: true })`);
    await room.goto(await room.evalJs('location.href'));
    await room.waitFor(`document.querySelectorAll('.m-part').length === 2 && /OrchestratinatorDesktop/.test(navigator.userAgent)`, { timeout: 15_000 });
    await floor.front?.();
    ok((await floorNow(id))?.standing === false, 'the fixture: the room\'s window is the app\'s, and its meeting does not stand', await floorNow(id));
  }
  await floor.click('svg.room[data-channel="lab"] .desk[data-agent="dee"] .deskHit');
  await floor.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === 'dee' && !!document.querySelector('#floor-panel [data-act="detach"]')`);
  await floor.press('#floor-panel [data-act="detach"]');
  const pop = await attach((u) => u.includes('popout=1') && u.includes('agent=dee'));
  await pop.waitFor(`!!document.querySelector('#p-text')`, { timeout: 8000 });
  ok(Number.isFinite(id) && id > 0, 'the fixture: a meeting room of two agents and a third agent\'s chat, each in its own window');
  const boxSel = '#p-text';
  await type(room, boxSel, 'half a thought for the room');
  await type(pop, '#p-text', 'half a thought for dee');
  await room.click('.m-to [data-act="m-to"][data-agent="bo"]');
  const toNow = () => room.evalJs(`[...document.querySelectorAll('.m-to [data-act="m-to"].on')].map((b) => b.dataset.agent).join()`);
  ok(await toNow() === 'bo', 'the fixture: the room is set to send to one agent', await toNow());
  // As it is left for the day: the cursor still in its box.
  await room.evalJs(`document.querySelector('#p-text').focus(); 1`);
  const leftAt = Date.now();
  for (const p of [room, pop]) await p.evalJs(`window.__mark = 1`);

  console.log('## the board comes back as another build');
  await stopServer(); await startServer('2'.repeat(40));
  if (seed.exitCode !== null) startSeed();
  ok(await reloaded(pop, 40_000), 'the detached chat reloads by itself');
  ok(await room.evalJs(`window.__mark === 1 && document.activeElement?.id === 'p-text'`), 'the meeting room\'s window, its cursor in the box, has not yet');
  ok(await reloaded(room, 150_000), 'and does once it is left alone');
  const waited = (Date.now() - leftAt) / 1000;
  ok(waited >= 118, `two minutes from the last touch, not sooner (${waited.toFixed(0)} s)`, waited);
  ok(await room.waitFor(`document.querySelectorAll('.m-part').length === 2`, { timeout: 12_000 }).then(() => true, () => false), 'the room is the same room, with both agents');
  await sleep(6000);
  const row = await meetingRow(id);
  ok(row && row.ended_at === null, 'the meeting did not end (6 s on)', row);
  ok((await floorNow(id))?.standing === false, 'and was not made standing, as closing its window in the app does', await floorNow(id));
  const db = new Database(join(TMP, 'r.db'), { readonly: true });
  const wins = db.prepare('SELECT COUNT(*) AS n FROM meeting_windows WHERE meeting_id = ?').get(id).n;
  db.close();
  ok(wins === 1, 'one window is open on it, the reloaded one', wins);
  ok(await toNow() === 'bo', 'and it still sends to the one agent it was set to', await toNow());
  const left = await room.evalJs(`document.querySelector('${boxSel}')?.value ?? null`);
  ok(left === 'half a thought for the room', 'the words typed for the room are still in its box', left);
  const draft = await pop.evalJs(`document.querySelector('#p-text')?.value ?? null`);
  ok(draft === 'half a thought for dee', 'and the words typed for the agent in its own', draft);
  ok(await floor.evalJs(`!!document.querySelector('svg.room[data-channel="lab"] .meetBox[data-meeting="${id}"]')`), 'the floor still draws the meeting');
  await room.shot(join(SHOTS, 'rebuilt-room.png')).catch(() => {});
  if (AS_APP) {
    ok(await room.evalJs('window.orchMeeting.hold().then(String)') === 'true', 'the app quitting after that holds the meeting');
    const at = await floorNow(id);
    ok(at?.held === true && at.next_launch === true, 'and it is one the app\'s floor opens again at its next launch', at);
  }
} catch (e) {
  fail++;
  console.log(`✗ the check threw: ${e?.stack ?? e}`);
} finally {
  seed?.kill('SIGTERM');
  await stopServer();
  // Its own Chrome, and waited for: left running it holds the port, and the
  // next run (a mutant, a control) is refused.
  await endBrowser?.(CDP); // by its pid: drive.mjs launched it
  for (let i = 0; i < 40 && await taken(`http://localhost:${CDP}/json/version`); i++) await sleep(250);
}
console.log(`${fail ? 'FAIL' : 'PASS'} · ${pass} of ${pass + fail}`);
process.exit(fail ? 1 : 0);
