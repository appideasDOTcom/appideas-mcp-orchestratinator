// 0.19.3 (QA, task 568), beside check-rebuilt.mjs: what is begun and not sent
// holds the page's own reload, with the cursor anywhere. Real mouse and keys.
// Each part begins something, clicks on plain text so no field has the
// cursor, brings the board back as another build, and reads that the page
// stays (14 s: past the 10 s of quiet and several polls) with what was begun
// in it; then sends or lets go of it, and reads that the page reloads.
//
//   node --experimental-websocket check-rebuilt-begun.mjs <dir> [boardPort=8931] [cdpPort=9281] [shots dir]
//   ONLY=pick,other,why,why-gap,behind,id,building,outage,relayed,filter   some of the parts
//
// Refuses a port anything answers on. About six minutes; `filter` is two of them. The hop is boardPort + 30.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
await import('../../../src/node-floor.js').catch((e) => { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; });

const [dirArg, bp = '8931', cp = '9281', shotsArg] = process.argv.slice(2);
const DIR = resolve(dirArg ?? '.');
const PORT = Number(bp); const CDP = Number(cp);
process.env.ORCH_CDP_PORT = String(CDP);
const { open, endBrowser } = await import(`${DIR}/.claude/skills/verify-ui-change/drive.mjs`);
const BOARD = `http://localhost:${PORT}`;
const TMP = mkdtempSync(join(tmpdir(), 'check-rebuilt-begun-'));
const SHOTS = shotsArg ? resolve(shotsArg) : TMP;
mkdirSync(SHOTS, { recursive: true });
const ONLY = process.env.ONLY?.split(',') ?? null;

const taken = async (url) => { try { await fetch(url, { signal: AbortSignal.timeout(800) }); return true; } catch (e) { return e.cause?.code !== 'ECONNREFUSED'; } };
if (await taken(`${BOARD}/health`)) { console.log(`refusing: PORT ${PORT} is taken`); process.exit(2); }
if (await taken(`http://localhost:${PORT + 30}/`)) { console.log(`refusing: PORT ${PORT + 30} (the hop) is taken`); process.exit(2); }
if (await taken(`http://localhost:${CDP}/json/version`)) { console.log(`refusing: CDP ${CDP} is taken`); process.exit(2); }

let pass = 0; let fail = 0;
const ok = (c, m, got) => { if (c) pass++; else fail++; console.log(`${c ? '✓' : '✗'} ${m}${c || got === undefined ? '' : `  — got ${JSON.stringify(got)}`}`); };

let server = null; let build = 0;
async function startServer() {
  build += 1;
  server = spawn(process.execPath, ['src/server.js'], {
    cwd: DIR,
    env: { ...process.env, ORCH_ADDONS_LIST: process.env.ORCH_ADDONS_LIST || 'off', PORT: String(PORT), DB_PATH: join(TMP, 'r.db'), ORCH_AUTH_TOKEN: 'k', ORCH_RELAY_SECRET: 'begun-secret-of-thirty-two-characters-or-more', ORCH_BUILD_COMMIT: build.toString(16).repeat(40).slice(0, 40) },
    stdio: 'ignore',
  });
  for (let i = 0; i < 300; i++) { try { if ((await fetch(`${BOARD}/health`)).ok) return; } catch { /* */ } await sleep(40); }
  throw new Error('server did not start');
}
async function stopServer() { if (!server) return; const s = server; server = null; s.kill('SIGTERM'); await new Promise((r) => (s.exitCode !== null ? r() : s.once('exit', r))); }

const say = (ev) => fetch(`${BOARD}/api/host/events`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' },
  body: JSON.stringify({ host_id: 'h1', events: [{ channel: 'lab', agent: 'bo', session_id: 'sess-bo', ...ev }] }),
});
// The prompt is said again with the board's first answer. A poll that reads the
// board before that redraws the form empty, whatever the build, which is
// another matter than the reload this check is about (GAP_MS=5000 shows it).
let standing = null;
const GAP_MS = Number(process.env.GAP_MS) || 0;
async function rebuild() { await stopServer(); await startServer(); if (standing) { if (GAP_MS) await sleep(GAP_MS); await say(standing); } }
const QUESTION = { kind: 'question', tool: 'AskUserQuestion', summary: 'q', options: [], tool_input: { questions: [{ question: 'Pick a colour', header: 'Colour', multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] }] } };
const PERMISSION = { kind: 'permission', tool: 'Bash', tool_input: { command: 'ls' }, summary: 'ls', options: [{ n: 1, text: 'Yes' }, { n: 2, text: 'No, and tell Claude what to do differently' }] };

let page = null; let seed = null; let hop = null;
const HOP = PORT + 30;   // the same board through the app's relay, as another computer sees it
try {
  await startServer();
  writeFileSync(join(TMP, 'ctl.json'), '{}');
  seed = spawn(process.execPath, [`${DIR}/.claude/skills/verify-ui-change/seed-meeting.mjs`, BOARD, '--db', join(TMP, 'r.db'), '--ctl', join(TMP, 'ctl.json')],
    { cwd: DIR, stdio: ['ignore', openSync(join(TMP, 'work.jsonl'), 'w'), openSync(join(TMP, 'seed.err'), 'w')] });
  await sleep(2500);
  page = await open({ base: BOARD, view: 'floor', floor: 'lab', port: CDP });
  await page.resize(1280, 1000);
  const ev = (js) => page.evalJs(js);
  const mark = () => ev(`window.__mark = 1; 'ok'`);
  const marked = () => ev(`window.__mark === 1`);
  const reloaded = (timeout) => page.waitFor(`window.__mark === undefined && document.readyState === 'complete'`, { timeout }).then(() => true, () => false);
  const hit = async (sel) => { await page.press(sel); await sleep(300); };
  const noCursor = () => ev(`document.activeElement === document.body`);
  // Pressed until the page has it: the switch is in the page before floor.js
  // is loaded and hears it, and a press in between is nobody's (QA proved it
  // on 0.20.4 and on 0.20.3 alike).
  const view = async (v) => {
    const on = `document.querySelector('#view-switch [data-view="${v}"]')?.getAttribute('aria-pressed') === 'true'`;
    for (let i = 0; i < 20 && !(await ev(on)); i++) { await page.click(`#view-switch [data-view="${v}"]`); await sleep(250); }
    if (!(await ev(on))) throw new Error(`the ${v} view was pressed 20 times and is not on`);
    await sleep(600);
  };
  const openBo = async () => {
    await page.waitFor(`!!document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="bo"]')`, { timeout: 15000 });
    if (await ev(`document.getElementById('floor-panel')?.dataset.agent`) !== 'bo') await page.click('svg.room[data-channel="lab"] .desk[data-agent="bo"] .deskHit');
    await page.waitFor(`document.getElementById('floor-panel')?.dataset.agent === 'bo'`, { timeout: 10000 });
  };
  const ask = async (id, what, sel) => {
    standing = { type: 'ask', request_id: id, ...what };
    await say(standing);
    await openBo();
    await page.waitFor(`!!document.querySelector('#floor-panel ${sel}')`, { timeout: 10000 });
    await sleep(500);
  };
  const gone = async () => { const id = standing.request_id; standing = null; await say({ type: 'ask', request_id: id, gone: true }); };
  /** The board comes back as another build; the page is read 14 s later. */
  const held = async (what, still) => {
    ok(await noCursor(), `the fixture: ${what}, and no field has the cursor`, await ev(`document.activeElement.outerHTML.slice(0, 90)`));
    await mark();
    await rebuild();
    await sleep(14_000);
    ok(await marked() && await ev(still), `${what}: the page is not reloaded, and it is still there (14 s)`);
  };
  const part = async (name, fn) => { if (!ONLY || ONLY.includes(name)) { console.log(`## ${name}`); await fn(); } };
  const picked = `!!document.querySelector('#floor-panel .p-ask input[value="2"]:checked')`;

  await part('pick', async () => {
    await ask('b-1', QUESTION, '.p-ask');
    await hit('#floor-panel .p-ask input[value="2"]');
    await hit('#floor-panel .p-qtext');
    await held('an answer picked', picked);
    await page.shot(join(SHOTS, 'begun-pick.png')).catch(() => {});
    standing = null;
    await hit('#floor-panel [data-act="ask-submit"]');
    ok(await reloaded(25_000), 'and once it is sent, the page reloads by itself');
    await say({ type: 'ask', request_id: 'b-1', gone: true });
  });

  await part('other', async () => {
    await ask('b-2', QUESTION, '.p-ask');
    await hit('#floor-panel .p-ask input[data-other]');
    await hit('#floor-panel .p-ask .p-other');
    await page.type('green, and a long reason');
    await hit('#floor-panel .p-qtext');
    await held('an answer typed', `document.querySelector('#floor-panel .p-other')?.value === 'green, and a long reason'`);
    await gone();
    ok(await reloaded(25_000), 'and once the question is gone (answered elsewhere), the page reloads');
  });

  await part('why', async () => {
    await ask('b-3', PERMISSION, '[data-act="deny-open"]');
    await hit('#floor-panel [data-act="deny-open"]');
    await page.type('use the other folder');
    await hit('#floor-panel .p-alert > div');
    await held('a reason written under Deny', `document.querySelector('#floor-panel .p-why:not(.hidden) .p-why-text')?.value === 'use the other folder'`);
    standing = null;
    await hit('#floor-panel .p-why [data-act="decide"]');
    await say({ type: 'ask', request_id: 'b-3', gone: true });
    ok(await reloaded(25_000), 'and once the refusal is sent, the page reloads');
  });

  // P14 (0.19.8): the board away long enough for the page to see it, then
  // back as another build with the prompt said again 5 s later, as a guest's
  // host can be. A begun form was kept over that gap (BEGUN_KEEP_MS); a
  // reason under Deny was taken down with its permission, and the page
  // reloaded without it.
  await part('why-gap', async () => {
    await ask('b-8', PERMISSION, '[data-act="deny-open"]');
    await hit('#floor-panel [data-act="deny-open"]');
    await page.type('the other branch');
    await hit('#floor-panel .p-alert > div');
    const why = `document.querySelector('#floor-panel .p-why:not(.hidden) .p-why-text')?.value === 'the other branch'`;
    ok(await noCursor(), 'the fixture: a reason written under Deny, and no field has the cursor', await ev(`document.activeElement.outerHTML.slice(0, 90)`));
    await mark();
    await stopServer();
    ok(await page.waitFor(`window.floorHolding?.() === true`, { timeout: 8000 }).then(() => true, () => false), 'the fixture: the page sees the board away');
    await startServer();
    await sleep(5000);
    ok(await marked() && await ev(why), 'the board back as another build, its permission not listed yet (5 s): the reason is still there, and the page not reloaded');
    await say(standing);
    await sleep(9000);
    ok(await marked() && await ev(why), 'the permission listed again: the reason is still there, and the page not reloaded (14 s)');
    standing = null;
    await hit('#floor-panel .p-why [data-act="decide"]');
    await say({ type: 'ask', request_id: 'b-8', gone: true });
    ok(await reloaded(25_000), 'and once the refusal is sent, the page reloads');
  });

  await part('behind', async () => {
    await ask('b-4', QUESTION, '.p-ask');
    await hit('#floor-panel .p-ask input[value="2"]');
    await view('board');
    await ev(`document.activeElement?.blur?.(); 'ok'`);
    await held('an answer picked, then the board looked at', picked);
    await gone();
    ok(await reloaded(25_000), 'and a form left behind the board, answered elsewhere, does not hold the page for good');
  });

  await part('id', async () => {
    await view('board');
    await page.waitFor(`!!document.querySelector('[data-act="id-edit"][data-agent="bo"]')`, { timeout: 10000 });
    await page.click('[data-act="id-edit"][data-agent="bo"]');
    await page.waitFor(`!!document.querySelector('.id-edit')`, { timeout: 5000 });
    await ev(`document.querySelector('.id-edit').focus(); document.querySelector('.id-edit').select(); 'ok'`);
    await page.type('bo-two');
    await hit('.panel-log h2');
    await held('an agent id half renamed', `document.querySelector('.id-edit')?.value === 'bo-two'`);
    await page.click('[data-act="id-cancel"]');
    ok(await reloaded(25_000), 'and once it is put back, the page reloads');
  });

  await part('building', async () => {
    await ev(`location.href = '/?settings=1'; 'ok'`);
    await page.waitFor(`!!document.querySelector('[data-set="building-edit"]')`, { timeout: 15000 });
    ok(await ev(`!document.querySelector('dialog[open]')`), 'the fixture: Settings as a page of its own, no dialog');
    await page.click('[data-set="building-edit"]');
    await page.waitFor(`!!document.querySelector('.bld-name-input')`, { timeout: 5000 });
    await page.type('Annexe');
    await hit('.bld-count');
    await held('a building half renamed', `document.querySelector('.bld-name-input')?.value.includes('Annexe')`);
    await page.click('[data-set="building-cancel"]');
    ok(await reloaded(25_000), 'and once it is put back, the page reloads');
    await ev(`location.href = '/'; 'ok'`);
    await page.waitFor(`!!document.querySelector('#view-switch [data-view="board"]')`, { timeout: 15000 });
  });

  // The other way an answer begun was lost (task 568): one poll that failed
  // took the form down, with no reload, and it came back empty. Only where the
  // failure is an answer, as the relay's 502 and 503 are: on the board's own
  // page nothing answers, the poll ends before it draws, and the fault is not
  // there to see. So both doors, and the hop's rows are the ones that hold it.
  const outage = async (door) => {
    const sent = (id) => readFileSync(join(TMP, 'work.jsonl'), 'utf8').split('\n').filter((l) => l.includes(id)).length;
    const failed = () => page.waitFor(`window.floorHolding?.() === true`, { timeout: 8000 }).then(() => sleep(400));   // and the draw after it
    // A board that comes back is read with its prompt said again at once, as
    // a host does at its registration: the page's polls are held from before
    // the start until the prompt is said, so a load that stretches the gap
    // between the two does not take a box down here. What a page does in
    // that gap is the rebuild part's (GAP_MS), not this one's (backlog,
    // 0.19.5's review).
    const hold = (on) => page.evalJs(on
      ? `(() => { window.__realFetch ??= window.fetch; window.__held = [];
          window.fetch = (u, o) => (window.__held && /\\/api\\/floor(\\?|$)/.test(String(u))) ? new Promise((res, rej) => { window.__held.push(() => window.__realFetch(u, { ...o, signal: undefined }).then(res, rej)); }) : window.__realFetch(u, o);
          return true; })()`
      : `(() => { const h = window.__held ?? []; window.__held = null; window.fetch = window.__realFetch; h.forEach((go) => go()); return h.length; })()`);
    // The hop's 502 can be slow to come back under load: wait for the words,
    // then read them (a fixed 500 ms read the button before they were drawn).
    const wordOn = async (sel) => { await page.waitFor(`/not sent/.test(document.querySelector(${JSON.stringify(sel)})?.textContent ?? '')`, { timeout: 8000 }).catch(() => {}); return ev(`document.querySelector(${JSON.stringify(sel)})?.textContent`); };
    const back = async () => { await hold(true); build -= 1; await startServer(); await say(standing); await hold(false); await page.waitFor(`window.floorHolding?.() === false && (!document.getElementById('freeze') || document.getElementById('freeze').classList.contains('hidden') || document.getElementById('freeze').hidden)`, { timeout: 20000 }); await sleep(2500); };
    const two = structuredClone(QUESTION);
    two.tool_input.questions.push({ question: 'Pick a day', header: 'Day', multiSelect: false, options: [{ label: 'Monday' }, { label: 'Friday' }] });
    const both = `document.querySelector('#floor-panel [data-q="0"] input[value="2"]')?.checked === true && document.querySelector('#floor-panel .p-q[data-q="1"] .p-other')?.value === 'any day but Friday'`;
    await view('floor');
    await ask(`b-5-${door}`, two, '.p-ask');
    await hit('#floor-panel .p-q[data-q="0"] input[value="2"]');
    await hit('#floor-panel [data-act="ask-tab"][data-q="1"]');
    await hit('#floor-panel .p-q[data-q="1"] input[data-other]');
    await page.type('any day but Friday');
    await hit('#floor-panel .p-q[data-q="1"] .p-qtext');
    ok(await ev(both), `${door}: the fixture: one question picked, the other typed`);
    await stopServer();
    await failed();
    ok(await ev(both), `${door}: a poll fails, and both answers are still in the form`);
    await page.press('#floor-panel [data-act="ask-submit"]');
    const said = await wordOn('#floor-panel [data-act="ask-submit"]');
    ok(/not sent/.test(said ?? ''), `${door}: Submit pressed while the board is away says it was not sent`, said);
    ok(await ev(both) && await ev(`!document.querySelector('#floor-panel [data-act="ask-submit"]').disabled`), `${door}: keeps both answers, and can be pressed again`);
    await page.shot(join(SHOTS, `begun-outage-${door}.png`)).catch(() => {});
    await back();
    ok(await ev(both), `${door}: the board answers again, the same build: both are still there`);
    ok(sent(`b-5-${door}`) === 0, `${door}: the fixture: the host was handed nothing yet`, sent(`b-5-${door}`));
    await hit('#floor-panel [data-act="ask-submit"]');
    await sleep(3000);
    ok(sent(`b-5-${door}`) === 1, `${door}: Submit pressed again hands the host the answers once`, sent(`b-5-${door}`));
    await gone();
    // Claude Code going on with the answers, which ends "sending your answers".
    await say({ type: 'turn', role: 'assistant', text: 'Blue it is', at: new Date().toISOString(), uuid: `b-5-turn-${door}` });
    await sleep(2500);

    await ask(`b-6-${door}`, PERMISSION, '[data-choice="allow"]');
    await stopServer();
    await failed();
    await page.press('#floor-panel [data-choice="allow"]');
    const word = await wordOn('#floor-panel [data-choice="allow"]');
    ok(/not sent/.test(word ?? ''), `${door}: Approve pressed while the board is away says it was not sent`, word);
    await back();
    ok(await ev(`(() => { const b = document.querySelector('#floor-panel [data-choice="allow"]'); return !!b && !b.disabled && b.textContent === 'Approve'; })()`) && sent(`b-6-${door}`) === 0, `${door}: and the permission still stands, unanswered`, sent(`b-6-${door}`));
    await hit('#floor-panel [data-choice="allow"]');
    await sleep(3000);
    ok(sent(`b-6-${door}`) === 1, `${door}: Approve pressed again hands the host the answer once`, sent(`b-6-${door}`));
    await gone();
    await sleep(2500);

    await ask(`b-7-${door}`, PERMISSION, '[data-act="deny-open"]');
    await hit('#floor-panel [data-act="deny-open"]');
    await page.type('not that one');
    await stopServer();
    await failed();
    await page.press('#floor-panel .p-why [data-act="decide"]');
    const deny = await wordOn('#floor-panel .p-why [data-act="decide"]');
    ok(/not sent/.test(deny ?? ''), `${door}: Send refusal pressed while the board is away says it was not sent`, deny);
    await back();
    ok(await ev(`document.querySelector('#floor-panel .p-why:not(.hidden) .p-why-text')?.value === 'not that one'`) && sent(`b-7-${door}`) === 0, `${door}: and its reason is still there`, sent(`b-7-${door}`));
    await hit('#floor-panel .p-why [data-act="decide"]');
    await sleep(3000);
    ok(sent(`b-7-${door}`) === 1, `${door}: Send refusal pressed again hands the host the refusal once`, sent(`b-7-${door}`));
    await gone();
  };
  await part('outage', async () => { await outage('direct'); });
  await part('relayed', async () => {
    hop = spawn(process.execPath, [`${DIR}/.claude/skills/verify-ui-change/relay-hop.mjs`, String(HOP), BOARD, 'k', 'begun-secret-of-thirty-two-characters-or-more'], { stdio: 'ignore' });
    await sleep(700);
    const own = page;
    page = await open({ base: `http://localhost:${HOP}`, view: 'floor', floor: 'lab', port: CDP });
    await page.resize(1280, 1000);
    ok(await page.evalJs(`window.floorViewer?.()?.remote === true`), 'the fixture: a page the board reads as relayed', await page.evalJs(`JSON.stringify(window.floorViewer?.())`));
    await outage('relayed');
    await page.close();
    page = own;
  });

  await part('filter', async () => {
    await view('board');
    await hit('#filter-text');
    await page.type('bo');
    const left = Date.now();
    ok(await ev(`document.activeElement.id === 'filter-text' && document.activeElement.value === 'bo'`), 'the fixture: the cursor left in the log\'s filter, with words in it');
    await mark();
    await rebuild();
    await sleep(14_000);
    ok(await marked(), 'it is not reloaded at once (14 s)');
    const did = await reloaded(130_000);
    const after = (Date.now() - left) / 1000;
    ok(did && after >= 118, `but two minutes on it is: a filter does not hold the page for good (${after.toFixed(0)} s)`, { did, after });
  });
} catch (e) {
  fail++;
  console.log(`✗ the check threw: ${e?.stack ?? e}`);
} finally {
  await page?.close().catch(() => {});
  seed?.kill();
  hop?.kill();
  await stopServer();
  await endBrowser?.(CDP); // by its pid: drive.mjs launched it
  for (let i = 0; i < 40 && await taken(`http://localhost:${CDP}/json/version`); i++) await sleep(250);
}
console.log(`${fail ? 'FAIL' : 'PASS'} · ${pass} of ${pass + fail}`);
process.exit(fail ? 1 : 0);
