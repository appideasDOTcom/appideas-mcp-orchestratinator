/*
 * Drive the real page over CDP, without rewriting the boilerplate every time.
 *
 * This file exists because the same thirty lines — connect, surface
 * exceptionDetails, do the localStorage-then-renavigate dance, read a probe file
 * — got written from scratch six times in one session before anyone noticed.
 * None of it is the interesting part of a UI check and all of it is a place to
 * make a silent mistake: a thrown handler with no exceptionDetails reads as "the
 * click did nothing", and a sleep that is too short reads as "the feature does
 * not work".
 *
 *   node --experimental-websocket <your-check>.mjs
 *
 *   import { open } from '<repo>/.claude/skills/verify-ui-change/drive.mjs';
 *
 *   const page = await open({ base: 'http://localhost:8905', view: 'floor' });
 *   console.log(await page.probe('probe.js'));       // a file of browser code
 *   await page.click('#floor-pick .chip.archived');
 *   await page.waitFor(`document.querySelectorAll('#floor-rooms .room').length === 1`);
 *   console.log(await page.probe('probe.js'));
 *   await page.shot('out.png', '#floor-pick');
 *   await page.close();
 *
 * Put the browser code in its own file and pass its path. Nested backticks
 * inside a heredoc inside a shell command break in ways that look like a page
 * bug — that is the reason for `probe(file)` rather than `probe(string)`.
 */
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, appendFileSync, mkdtempSync, mkdirSync, readdirSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEBUG_PORT = Number(process.env.ORCH_CDP_PORT ?? 9222);
/** How long any single CDP command may go unanswered before it throws. See cmd(). */
const CMD_TIMEOUT_MS = Number(process.env.ORCH_CDP_TIMEOUT_MS ?? 30_000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Is a headless Chrome already listening? Reuse it rather than piling them up. */
async function browserUp(port) {
  try { return (await fetch(`http://localhost:${port}/json/version`)).ok; } catch { return false; }
}

/**
 * A browser, launched if one is not already there.
 *
 * The profile goes in tmpdir rather than the repo — a --user-data-dir inside the
 * working tree turns up in `git status` as a few thousand untracked files, which
 * is a genuinely alarming thing to hand someone whose review method is the diff.
 */
export async function browser({ port = DEBUG_PORT } = {}) {
  if (await browserUp(port)) return { port, launched: false };
  sweepProfiles();
  const profile = mkdtempSync(join(tmpdir(), 'orch-cdp-'));
  const proc = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${port}`, '--disable-gpu',
    '--no-first-run', `--user-data-dir=${profile}`, '--window-size=1500,1000',
    // Extra flags for a check that needs them, e.g. check-popout.mjs's
    // shortened throttling grace. Only a browser this launches takes them:
    // a Chrome already on the port is reused as it was started.
    ...(process.env.ORCH_CHROME_ARGS ?? '').split(' ').filter(Boolean),
    'about:blank',
  ], { stdio: 'ignore', detached: true });
  proc.unref();
  // Ended by its pid, never by a match on a command line (CLAUDE.md, "On this
  // machine"): endBrowser() for a check that ends its own, and
  // ORCH_CDP_PIDFILE ("<pid> <port>" a line) for a runner that ends it after
  // the check has exited (own-pids.sh, end_chrome).
  launched.set(port, proc);
  if (process.env.ORCH_CDP_PIDFILE) { try { appendFileSync(process.env.ORCH_CDP_PIDFILE, `${proc.pid} ${port}\n`); } catch { /* the runner's folder is gone */ } }
  // Up to 40 s for the browser to start: no row has run yet, so a long wait
  // here hides nothing, and 9 s was "never answered" on this Mac at a load of
  // 120 to 170 (three checks in one morning, 2026-12-13).
  for (let i = 0; i < 266; i++) {
    if (await browserUp(port)) return { port, launched: true, profile };
    await sleep(150);
  }
  throw new Error(`Chrome never answered on :${port} — is it at ${CHROME}?`);
}

/** The Chromes browser() launched in this process, by port. */
const launched = new Map();

/**
 * End the Chrome this process launched on `port`, by its own child handle, and
 * wait for the port to close. A child that has already exited is left alone
 * (its pid may be another program's by now), and so is a Chrome this process
 * found already running and reused. The handle needs no `ps`, so it ends the
 * same Chrome on Windows (measure-the-desktop/windows/check-page.mjs).
 */
export async function endBrowser(port = DEBUG_PORT) {
  const proc = launched.get(port);
  if (!proc) return false;
  launched.delete(port);
  if (proc.exitCode !== null || proc.signalCode !== null) return false;
  try { proc.kill(); } catch { return false; }
  for (let i = 0; i < 40 && await browserUp(port); i++) await sleep(250);
  return true;
}

/**
 * Profiles of browsers long gone. Nothing took one away when its check
 * ended, and on 2026-12-17 this Mac held 1,994 of them, 19.8 GB, the oldest
 * two weeks old. A check's own browser may outlive it and be reused, so the
 * profile cannot go as the check ends: each launch takes away those over an
 * hour old that no running Chrome names. (A day, until 0.19.11's round left
 * 358 of them in one, 21 GB.) Best effort, and never a reason for a check to
 * fail.
 */
function sweepProfiles(olderMs = 3600_000) {
  try {
    const dir = tmpdir();
    const old = readdirSync(dir).filter((n) => n.startsWith('orch-cdp-'))
      .filter((n) => { try { return Date.now() - statSync(join(dir, n)).mtimeMs > olderMs; } catch { return false; } });
    if (!old.length) return;
    const running = runningCommands();
    for (const n of old) if (!running.includes(n)) { try { rmSync(join(dir, n), { recursive: true, force: true }); } catch { /* another check's, or gone */ } }
  } catch { /* no ps, no tmpdir: leave them */ }
}

/**
 * Every running process's command line, as one string. Windows has no
 * `ps -Ao`: Git's ps there prints no command lines, and with none on PATH the
 * call throws, so nothing was ever swept (core-windows, 13521). CIM reads them.
 */
function runningCommands() {
  const opts = { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true };
  if (process.platform !== 'win32') return execFileSync('ps', ['-Ao', 'command'], opts);
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }'], opts);
}

/** What "the page has finished its first render" means, per view. */
const READY = {
  floor: `!!document.querySelector('#floor-rooms .room, #floor-rooms .q-empty')`,
  board: `!!document.querySelector('.channel, .min-pill, main .empty')`,
};

/**
 * Open the board or the floor and hand back something to drive it with.
 *
 * `view` and `floor` are written to localStorage — which cannot be
 * done from about:blank (no origin: "SecurityError: Access is denied for this
 * document"), so this navigates to get an origin, writes, and navigates again.
 * That dance is the single most-repeated mistake in driving this page.
 */
export async function open({
  base = 'http://localhost:8787',
  view = null,          // 'floor' | 'board' | null to leave whatever is stored
  floor = undefined,    // channel name, or '' for all floors
  ready = undefined,    // a JS expression to wait for; defaults per view
  port = DEBUG_PORT,
} = {}) {
  if (typeof WebSocket === 'undefined') {
    throw new Error('no WebSocket — run node with --experimental-websocket (node 20)');
  }
  await browser({ port });
  const target = await (await fetch(`http://localhost:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const page = await connect(target);
  await page.goto(base);
  const sets = [];
  if (view) sets.push(`localStorage.setItem('orch.view', ${JSON.stringify(view)})`);
  if (floor !== undefined) sets.push(`localStorage.setItem('orch.floor', ${JSON.stringify(floor)})`);
  // There is no `minimized` any more: putting a floor away is the server's
  // archive flag (issue #21), so a check seeds it with POST /api/admin/channel/archive.
  if (sets.length) { await page.evalJs(`${sets.join(';')};'ok'`); await page.goto(base); }
  await page.waitFor(ready ?? READY[view] ?? `document.readyState === 'complete'`, { timeout: 15000 });
  return page;
}

/**
 * A window the page opened itself — a desk's popout (issue #19) — as its own
 * target, driven like any page. `match` is a test on the target's URL; the
 * wait is for the window to exist, since window.open returns before it does.
 * A popup is only opened on real input (`press()`), never a dispatched click:
 * the browser blocks window.open without a user gesture, and returns null.
 */
export async function attach(match, { port = DEBUG_PORT, timeout = 8000 } = {}) {
  const until = Date.now() + timeout;
  for (;;) {
    const list = await (await fetch(`http://localhost:${port}/json/list`)).json();
    const t = list.find((x) => x.type === 'page' && match(x.url));
    if (t) {
      const page = await connect(t);
      await page.waitFor(`document.readyState === 'complete'`, { timeout: 15000 });
      return page;
    }
    if (Date.now() > until) throw new Error(`no window matching ${match} within ${timeout}ms — open: ${list.map((x) => x.url).join(', ')}`);
    await sleep(100);
  }
}

/** The pages open now, by URL — for asserting a window closed, or that a second was never opened. */
export async function targets({ port = DEBUG_PORT } = {}) {
  return (await (await fetch(`http://localhost:${port}/json/list`)).json()).filter((x) => x.type === 'page').map((x) => x.url);
}

async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const waiting = new Map();
  // Every console warning and error the page writes, and every uncaught
  // exception, from the moment this connects — read with `console()`. A
  // check asked "no console warnings, no errors" (issue #19 with #13
  // merged) cannot answer it from the DOM.
  const said = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'warning' || m.params.type === 'error')) {
      said.push(`${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    } else if (m.method === 'Runtime.exceptionThrown') {
      said.push(`exception: ${m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text}`);
    } else if (m.method === 'Log.entryAdded' && (m.params.entry.level === 'warning' || m.params.entry.level === 'error')) {
      said.push(`${m.params.entry.level} (${m.params.entry.source}): ${m.params.entry.text}${m.params.entry.url ? ` ${m.params.entry.url}` : ''}`);
    }
  };
  await new Promise((res) => { ws.onopen = res; });
  /* Every command carries a deadline, because the failure without one is silent
     and total.

     `evalJs` sends `awaitPromise: true`, so Runtime.evaluate does not answer
     until the injected expression's promise settles. Injected code that never
     settles therefore hangs this socket for ever — no error, no output, no
     exceptionDetails, just a script that never returns. Measured 2026-09-04
     against a real page: a shot script stubbed `window.fetch` to freeze the
     poll while it measured element rects, and the overlay it then injected
     began with `await fetch('./styles.css')`. That deadlock reads exactly like
     a slow page, and it cost most of an hour and three wrong theories about
     Chrome before anyone suspected the driver.

     Generous, because a legitimate evaluation may sit on a deliberate settle
     (`new Promise(r => setTimeout(r, 1800))`) and a navigation may be slow. The
     point is a floor under "for ever", not a tight bound. */
  const cmd = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id;
    const timer = setTimeout(() => {
      waiting.delete(i);
      rej(new Error(
        `CDP ${method} never answered after ${CMD_TIMEOUT_MS}ms. What is observed is silence, ` +
        `not a page error. The usual cause is injected code returning a promise that never ` +
        `settles — check whether the page's fetch/XHR was stubbed before the code that uses it.`));
    }, CMD_TIMEOUT_MS);
    waiting.set(i, (m) => { clearTimeout(timer); res(m); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });

  /* Throwing rather than returning undefined on a page-side exception. A
     handler that threw otherwise reads exactly like a handler that ran and did
     nothing, and that difference has cost whole rounds here. */
  const evalJs = async (expression) => {
    const m = await cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    const ex = m.result?.exceptionDetails;
    if (ex) throw new Error(`page threw: ${ex.exception?.description ?? ex.text}`);
    return m.result?.result?.value;
  };

  const waitFor = async (expression, { timeout = 8000, every = 100 } = {}) => {
    // An observable, not a timer — see the floor's own spinner rules. A fixed
    // sleep is either slower than it needs to be or shorter than it needs to be,
    // and the second one is indistinguishable from a broken feature.
    const until = Date.now() + timeout;
    for (;;) {
      if (await evalJs(`!!(${expression})`)) return true;
      if (Date.now() > until) throw new Error(`waitFor timed out after ${timeout}ms: ${expression}`);
      await sleep(every);
    }
  };

  await cmd('Page.enable');
  await cmd('Runtime.enable');
  // A colour scheme named by ORCH_COLOR_SCHEME (light or dark), for captures:
  // headless Chrome follows the Mac's, so the 0.18.3 reshoot came out dark
  // (desktop-dev). Only when asked, so every check still runs on what it ran
  // on before; shoot-readme.sh asks for light.
  if (process.env.ORCH_COLOR_SCHEME) await cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: process.env.ORCH_COLOR_SCHEME }] });
  await cmd('Log.enable');
  // Page coverage for `npm run coverage` (scripts/coverage/; costmo's ruling
  // on the milestone audit, 2026-11-17, item B; QA's instrument made
  // permanent). Inert unless PAGECOV names a folder. Chrome's precise
  // coverage resets its counters at every take, so each take is an
  // increment and is its own file, written every second and at close().
  // Not covered by this: windows a page opens itself (popouts, meeting
  // rooms) and the hub SharedWorker, which are not targets drive.mjs holds.
  let takeCov = async () => {};
  let stopCov = () => {};
  if (process.env.PAGECOV) {
    const { writeFileSync: wcov, mkdirSync: mcov } = await import('node:fs');
    mcov(process.env.PAGECOV, { recursive: true });
    await cmd('Profiler.enable');
    await cmd('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
    let covN = 0;
    takeCov = async () => { try { const r = await cmd('Profiler.takePreciseCoverage'); const res = r?.result?.result; if (res?.length) wcov(`${process.env.PAGECOV}/page-${process.pid}-${target.id}-${++covN}.json`, JSON.stringify({ result: res })); } catch { /* the page may be gone */ } };
    // Stopped by close(), before the socket goes. Left running, a tick that
    // landed while the socket was closing armed cmd()'s 30 s timer on a
    // socket that would never answer, and every later tick armed another, so
    // a check that ends by running out of code (check-hide) never exited.
    // Seen only under load, where the close is slow (QA, 2026-11-18: an hour
    // at load 34, in the audit's re-measure at 37672c4).
    const every = setInterval(takeCov, 1000);
    every.unref();
    stopCov = () => clearInterval(every);
  }
  const goto = async (url) => {
    await cmd('Page.navigate', { url });
    await waitFor(`document.readyState === 'complete'`, { timeout: 15000 });
  };

  return {
    targetId: target.id,
    /** Make this page's tab the one in front: a tab behind another is `hidden`, and Chrome throttles its timers. */
    front: async () => { await cmd('Page.bringToFront'); },
    /** Minimize this page's window, or bring it back ('normal'): a minimized window is `hidden`, and its timers are throttled. */
    windowState: async (state) => {
      const got = await cmd('Browser.getWindowForTarget', { targetId: target.id });
      const windowId = got.result?.windowId;
      if (windowId == null) throw new Error(`no window for this target: ${JSON.stringify(got.error ?? got.result)}`);
      await cmd('Browser.setWindowBounds', { windowId, bounds: { windowState: state } });
    },
    /**
     * This page's window as the browser has it: `{ left, top, width, height,
     * windowState }`. Given bounds, it places the window first. For a page
     * that moves or raises another window (window.moveTo, window.focus),
     * this is the reading the page cannot fake: what its own `screenX` says
     * is the page's word, and this is the browser's.
     */
    windowBounds: async (bounds = null) => {
      const got = await cmd('Browser.getWindowForTarget', { targetId: target.id });
      const windowId = got.result?.windowId;
      if (windowId == null) throw new Error(`no window for this target: ${JSON.stringify(got.error ?? got.result)}`);
      if (!bounds) return got.result.bounds;
      await cmd('Browser.setWindowBounds', { windowId, bounds });
      return (await cmd('Browser.getWindowForTarget', { targetId: target.id })).result.bounds;
    },
    /**
     * Which browser window this page is in: two tabs of one window share an
     * id, and a page opened as a window of its own (a popup) has another
     * (task 315's "Open new floors"). Bounds alone cannot tell them apart
     * in a headless browser, which may draw every window in one place.
     */
    windowId: async () => (await cmd('Browser.getWindowForTarget', { targetId: target.id })).result?.windowId ?? null,
    /** The console's warnings and errors and the uncaught exceptions so far; `clear` empties the list after reading it. */
    console: ({ clear = false } = {}) => { const out = said.slice(); if (clear) said.length = 0; return out; },
    evalJs,
    /** A raw DevTools command, for what has no helper (reduced motion). */
    cmd,
    waitFor,
    goto,
    /**
     * Force the viewport size for this tab, whatever the browser was launched with.
     *
     * `browser()` reuses any Chrome already on the port, so its `--window-size`
     * is whoever-got-there-first — fine for a pass/fail check, not fine for a
     * picture. A documentation shot that needs room (a legend beside the room,
     * say) must state its own width or it silently composes against someone
     * else's. Overriding here rather than at launch is what makes that work on
     * a reused browser.
     */
    resize: async (width, height, { dpr = 1 } = {}) => {
      // `dpr` is the device pixel ratio the page is told it has. A landing-page
      // capture is asked for at DPR 2 (3200x2000 from a 1600x1000 viewport);
      // the clip `scale` on shot() is a different thing — it scales the
      // capture, not what the page believes about itself.
      await cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
      return { width, height, dpr };
    },
    /**
     * Tell the page which colour scheme the reader prefers: 'light', 'dark',
     * or null for the browser's own. The stylesheet has one palette per
     * scheme and a headless Chrome takes the machine's, so a colour that
     * only works on one of them is otherwise never looked at.
     */
    scheme: async (value) => cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: value ?? '' }] }),
    /** Run `js` in every document this page loads from now on, before the page's own scripts (e.g. to make its first poll fail). */
    beforeLoad: async (js) => (await cmd('Page.addScriptToEvaluateOnNewDocument', { source: js })).result?.identifier ?? null,
    /** Run a file of browser code and return whatever it evaluates to. */
    probe: (file) => evalJs(readFileSync(file, 'utf8')),
    /**
     * Click, the way this page's delegated handlers expect. Floor pills read the
     * event target, so a bare .click() on some of them does nothing at all.
     */
    click: async (selector) => evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('no element for ' + ${JSON.stringify(selector)});
      // cancelable, as a person's click always is: without it preventDefault()
      // does nothing, and a click on a link the page handles itself (the
      // floor chips, task 315) followed the link and reloaded the page.
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return true;
    })()`),
    /**
     * A real press, move and release, through the browser's own input
     * pipeline rather than a dispatched event.
     *
     * `click()` above builds a MouseEvent and so names its own target. Where
     * the browser decides the target — a click dispatched on the nearest
     * common ancestor of where the button went down and where it came up, so
     * a drag out of a text field onto a modal's backdrop is a click on the
     * `<dialog>` (issue #11) — only real input says what a person gets.
     * `from` and `to` are each a selector (its centre) or `{ x, y }` in CSS
     * pixels; the same point for both is a plain click there.
     *
     * A plain click sends no moves unless `steps` asks for them. With the
     * drag's six it took 300–600 ms from press to release, because each move
     * is a CDP round trip. A dialog that redraws its body in that time, like
     * Take a desk when its folder listing arrives, replaced the button under
     * the held mouse. The release then landed on `#dlg-body` and no click
     * fired: 14 of 26 trials, against 0 of 20 with no moves (QA, PR #36 N1).
     * A drag keeps its moves, because the moves are the gesture.
     * `held` is a function run before the release, with the button down.
     * `follow` measures a selector `to` again after `held`, so the release
     * lands on that element wherever it now is: a pointer that tracked it
     * through a layout shift. It is for asking whether an element survived
     * (issue #37's patch), apart from whether it moved; say the move too.
     */
    press: async (from, to = from, { steps, held, follow = false, modifiers = 0, button = 'left' } = {}) => {
      const at = async (p) => (typeof p === 'string'
        ? JSON.parse(await evalJs(`(() => {
            const el = document.querySelector(${JSON.stringify(p)});
            if (!el) throw new Error('no element for ' + ${JSON.stringify(p)});
            const r = el.getBoundingClientRect();
            return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
          })()`))
        : p);
      const a = await at(from);
      // One read for a click: a second could land after a layout shift and
      // turn the click into a short drag.
      const b = to === from ? a : await at(to);
      steps ??= a.x === b.x && a.y === b.y ? 0 : 6;
      // `modifiers` is CDP's mask (Alt 1, Ctrl 2, Meta/⌘ 4, Shift 8) and
      // `button` 'left' or 'middle': a ⌘-click or a middle-click on a link is
      // the browser's own "open elsewhere" (task 315's floor chips).
      const held1 = button === 'middle' ? 4 : 1;
      // A move with the button held names that button: sent as 'none', Chrome
      // does not take it as a drag, and a textarea's resize handle stayed
      // where it was (check-chatbox and check-pop-foot red at the 0.14.0
      // release gate, 2026-11-20, from this line's first cut).
      const mouse = (type, { x, y }, buttons) => cmd('Input.dispatchMouseEvent',
        { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : button, buttons: buttons ? held1 : 0, clickCount: 1, modifiers });
      await mouse('mouseMoved', a, 0);
      await mouse('mousePressed', a, 1);
      for (let i = 1; i <= steps; i++) {
        await mouse('mouseMoved', { x: a.x + (b.x - a.x) * i / steps, y: a.y + (b.y - a.y) * i / steps }, 1);
      }
      // `held` runs with the button still down at the end point: what a
      // drag looks like before the page hears it end (issue #13's handle,
      // whose limit is only visible mid-drag).
      const during = held ? await held() : undefined;
      const end = follow && typeof to === 'string' ? await at(to) : b;
      if (end !== b) await mouse('mouseMoved', end, 1);
      await mouse('mouseReleased', end, 0);
      return { from: a, to: end, during, moved: { x: end.x - b.x, y: end.y - b.y } };
    },
    /**
     * The pointer moved onto `to` (a selector's centre, or `{ x, y }`) with
     * no button down: real input, so `:hover` is what a person gets, and
     * nothing is pressed. For a control whose press does something to read
     * apart from its hover (PR #56 Info 4: "In a meeting" raises a window).
     * `held` runs with the pointer there and its answer is returned.
     */
    hover: async (to, { held } = {}) => {
      const p = typeof to === 'string'
        ? JSON.parse(await evalJs(`(() => {
            const el = document.querySelector(${JSON.stringify(to)});
            if (!el) throw new Error('no element for ' + ${JSON.stringify(to)});
            const r = el.getBoundingClientRect();
            return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
          })()`))
        : to;
      await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'none', buttons: 0 });
      return held ? held() : undefined;
    },
    /**
     * A real key press — `key` as KeyboardEvent.key names it ('Escape', 'Enter').
     *
     * `shift` holds Shift for it. `text` is what the key types if nothing
     * prevents it: a `rawKeyDown` alone types nothing, so Shift+Enter in a
     * textarea adds its newline only as `key('Enter', { shift: true, text: '\r' })`.
     */
    key: async (key, { shift = false, text = undefined } = {}) => {
      const code = key.length === 1 ? `Key${key.toUpperCase()}` : key;
      const vk = { Escape: 27, Enter: 13, Tab: 9 }[key] ?? key.toUpperCase().charCodeAt(0);
      const modifiers = shift ? 8 : 0;
      await cmd('Input.dispatchKeyEvent', text === undefined
        ? { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers }
        : { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers, text, unmodifiedText: text });
      await cmd('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
    },
    /** Text typed at the focus through the browser's own input, as a
     *  keystroke or a paste arrives: one `input` event, `.value` changed. */
    type: async (text) => cmd('Input.insertText', { text }),
    /** A PNG of one element, with a little air around it. `scale` to read pixels. */
    shot: async (path, selector = null, { pad = 8, scale = 3, full = false, beyond = false } = {}) => {
      // The folder is made here. check-hide given an out-dir that did not
      // exist yet died on its first shot with ENOENT, after drawing its first
      // step, and read as a check that failed (PR #57's release run).
      mkdirSync(dirname(path), { recursive: true });
      // `beyond` crops an element that runs past the window: the clip is
      // taken in page coordinates (the rect plus the scroll) and painted with
      // captureBeyondViewport. Without it, rows below the window come out as
      // dark ground (operating-shot.mjs's activity log, 2026-11-05). Off by
      // default so every existing check crops exactly as it did.
      // `full` captures the whole document rather than the viewport, at the
      // page's own DPR: for a view taller than the window (the building). The
      // clip is the document's size; `captureBeyondViewport` is what lets the
      // clip reach past the bottom of the window. It also widens the page for
      // the capture, so a layout that changes with width (the Teams columns,
      // at 1440 one step from four) can be re-dealt by the shot itself. Shoot
      // those with the viewport, not `full`.
      if (full && !selector) {
        const size = JSON.parse(await evalJs(`JSON.stringify({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight })`));
        const png = await cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true,
          clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } });
        writeFileSync(path, Buffer.from(png.result.data, 'base64'));
        return path;
      }
      const clip = selector
        ? JSON.parse(await evalJs(`(() => {
            const el = document.querySelector(${JSON.stringify(selector)});
            if (!el) throw new Error('no element for ' + ${JSON.stringify(selector)});
            const r = el.getBoundingClientRect();
            const ox = ${beyond} ? window.scrollX : 0, oy = ${beyond} ? window.scrollY : 0;
            return JSON.stringify({ x: Math.max(0, r.x + ox - ${pad}), y: Math.max(0, r.y + oy - ${pad}), width: r.width + ${pad * 2}, height: r.height + ${pad * 2} });
          })()`))
        : null;
      const png = await cmd('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale } } : {}), ...(beyond ? { captureBeyondViewport: true } : {}) });
      writeFileSync(path, Buffer.from(png.result.data, 'base64'));
      return path;
    },
    /* Closes this tab's socket, not the browser: leaving Chrome up is what makes
       the next check start in a second rather than three. endBrowser(port),
       or the runner's end_chrome (own-pids.sh), when you are done with it. */
    close: async () => {
      stopCov();
      await takeCov();
      // The page this asks to close is the one that carries the answer, and it
      // can go first. Its socket closing is then the answer.
      const answer = cmd('Target.closeTarget', { targetId: target.id });
      const mine = id;
      const gone = () => { waiting.get(mine)?.({}); waiting.delete(mine); };
      if (ws.readyState > 1) gone(); else ws.addEventListener('close', gone);
      await answer;
      ws.close();
    },
  };
}
