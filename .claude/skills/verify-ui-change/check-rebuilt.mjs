// 0.19.3 (QA 11536) on the real page: a board that comes back as another
// build, with no update started from the page (the desktop app's update, a
// deploy by hand), reloads every page open on it once nobody is using it:
// never while a dialog is open or a key was pressed in the last 10 s, once
// after, and never again. A server from <dir>, restarted on the same
// database as another commit (ORCH_BUILD_COMMIT), which is what a rebuild is.
//
//   node --experimental-websocket check-rebuilt.mjs <dir> [boardPort=8927] [cdpPort=9277] [shots dir]
//
// Refuses a port anything answers on. About a minute and a half.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
await import('../../../src/node-floor.js').catch((e) => { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; });

const [dirArg, bp = '8927', cp = '9277', shotsArg] = process.argv.slice(2);
const DIR = resolve(dirArg ?? '.');
const PORT = Number(bp); const CDP = Number(cp);
process.env.ORCH_CDP_PORT = String(CDP);
const { open, endBrowser } = await import(`${DIR}/.claude/skills/verify-ui-change/drive.mjs`);
const BOARD = `http://localhost:${PORT}`;
const TMP = mkdtempSync(join(tmpdir(), 'check-rebuilt-'));
const SHOTS = shotsArg ? resolve(shotsArg) : TMP;
mkdirSync(SHOTS, { recursive: true });
const C1 = '1'.repeat(40); const C2 = '2'.repeat(40);

const taken = async (url) => { try { await fetch(url, { signal: AbortSignal.timeout(800) }); return true; } catch (e) { return e.cause?.code !== 'ECONNREFUSED'; } };
if (await taken(`${BOARD}/health`)) { console.log(`refusing: PORT ${PORT} is taken`); process.exit(2); }
if (await taken(`http://localhost:${CDP}/json/version`)) { console.log(`refusing: CDP ${CDP} is taken`); process.exit(2); }

let pass = 0; let fail = 0;
const ok = (c, m, got) => { if (c) pass++; else fail++; console.log(`${c ? '✓' : '✗'} ${m}${c || got === undefined ? '' : `  — got ${JSON.stringify(got)}`}`); };

let server = null;
async function startServer(commit) {
  server = spawn(process.execPath, ['src/server.js'], {
    cwd: DIR,
    env: { ...process.env, ORCH_ADDONS_LIST: process.env.ORCH_ADDONS_LIST || 'off', PORT: String(PORT), DB_PATH: join(TMP, 'b.db'), ORCH_AUTH_TOKEN: 'k', ORCH_BUILD_COMMIT: commit },
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BOARD}/health`)).ok) return; } catch { /* */ } await sleep(150); }
  throw new Error('server did not start');
}
async function stopServer() { if (!server) return; const s = server; server = null; s.kill('SIGTERM'); await new Promise((r) => (s.exitCode !== null ? r() : s.once('exit', r))); }
const rebuild = async (commit) => { await stopServer(); await startServer(commit); };

let page = null;
try {
  await startServer(C1);
  page = await open({ base: BOARD, view: 'board', port: CDP });
  const ev = (js) => page.evalJs(js);
  const marked = () => ev(`window.__mark === 1`);
  const reloaded = (timeout) => page.waitFor(`window.__mark === undefined && document.readyState === 'complete'`, { timeout }).then(() => true, () => false);

  console.log('## a dialog open: no reload under it');
  await ev(`window.__mark = 1; 'ok'`);
  await page.click('#open-settings');
  ok(await ev(`document.getElementById('settings-dlg').open`), 'the fixture: Settings is open');
  await rebuild(C2);
  ok((await (await fetch(`${BOARD}/health`)).json()).commit === C2, 'the fixture: the board answers as another commit, with no update started from the page');
  await sleep(16_000);
  ok(await marked() && await ev(`document.getElementById('settings-dlg').open`), 'with a dialog open the page is not reloaded (16 s: past the quiet time and several polls)');

  console.log('## a key pressed: not for 10 s, then once');
  await page.click('[data-set="close"]');
  await page.key('Escape');
  const pressed = Date.now();
  await sleep(6_000);
  ok(await marked(), 'the dialog closed and a key pressed: 6 s on, still not reloaded');
  ok(await reloaded(20_000), 'and it reloads by itself once nobody has touched it');
  const after = (Date.now() - pressed) / 1000;
  ok(after >= 10, `not before 10 s from the key (${after.toFixed(1)} s)`, after);
  await page.shot(join(SHOTS, 'rebuilt.png')).catch(() => {});

  console.log('## once, not again');
  await ev(`window.__mark = 1; 'ok'`);
  await sleep(14_000);
  ok(await marked(), 'a page loaded from the new build is not reloaded again (14 s on)');
  await rebuild(C2);
  await sleep(14_000);
  ok(await marked(), 'nor by a restart of the same build');

  console.log('## typing in a field holds it');
  await rebuild(C1);
  await ev(`(() => { const i = document.querySelector('input[type="search"], input[type="text"], textarea'); if (!i) return 'none'; i.focus(); return i.tagName; })()`);
  const focused = await ev(`document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)`);
  if (focused) {
    await sleep(14_000);
    ok(await marked(), 'with a text field in focus the page is not reloaded (14 s)');
    await ev(`document.activeElement.blur(); 'ok'`);
    ok(await reloaded(20_000), 'and once it is left, it reloads');
  } else console.log('- the board view has no text field to focus here; the rule is held by test:update and the dialog rows above');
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
