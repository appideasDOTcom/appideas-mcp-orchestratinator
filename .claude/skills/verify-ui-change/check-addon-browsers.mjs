#!/usr/bin/env node
/**
 * An add-on's view in the browsers check-addons does not drive: Firefox and
 * WebKit (Safari's engine), with Chromium beside them as the one whose
 * answers are known. Every wall a view has is a browser's (the sandbox, the
 * policy in its file, `frame-src 'self'` on the page), so each engine is
 * asked, on this tree's real board and its real /addon page.
 *
 *   [SHOTS=<folder>] node check-addon-browsers.mjs [repo] [chromium|webkit|firefox …]
 *   ONLY=saves …      # only the file a view saves (or ONLY=walls, only the ways out)
 *
 * Its own board (PORT, 9150), a second origin (PORT+1) standing in for the
 * outside, and one stand-in computer. One view a browser, all at once: about
 * 25 seconds. Headless, in scratch profiles; ends what it started by pid.
 * The browsers are Playwright's own builds (PLAYWRIGHT names the package, else
 * the desktop repo's), from ~/Library/Caches/ms-playwright or
 * PLAYWRIGHT_BROWSERS_PATH. One that is not there is said, never passed; to
 * fetch it without touching that folder:
 *   PLAYWRIGHT_BROWSERS_PATH=<scratch> node <playwright-core>/cli.js install firefox
 *
 * Playwright's WebKit is Safari's engine and not Safari: its windows and
 * pop-up blocker are not read here.
 */
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(process.argv[2] ?? join(HERE, '../../..'));
const WHICH = process.argv.length > 3 ? process.argv.slice(3) : ['chromium', 'webkit', 'firefox'];
const PORT = Number(process.env.PORT ?? 9150);
const base = `http://localhost:${PORT}`;
const OUT = `http://127.0.0.1:${PORT + 1}`;   // another site than localhost
const PW = process.env.PLAYWRIGHT ?? join(REPO, '../orchestratinator-desktop/node_modules/playwright-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 12000) => { const stop = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > stop) return null; await sleep(60); } };
const { boardProtocol } = await import('./board-protocol.mjs');

/** What the view does: every way out it has, then what the page asks of it. */
const VIEW = (who) => `<!doctype html><title>v</title><body style="margin:0"><button id="b" style="width:100vw;height:100vh">press</button><script>
const OUT = '${OUT}', BOARD = '${base}', WHO = '${who}';
let n = 0; const waits = new Map();
const send = (m) => parent.postMessage({ orch: 1, ...m }, '*');
const call = (what, data) => new Promise((ok) => { const id = 'c' + (++n); waits.set(id, ok); send({ type: 'call', id, tool: 'report', arguments: { who: WHO, what, data } }); });
const t = async (fn) => { try { return await Promise.race([fn(), new Promise((r) => setTimeout(() => r('no answer'), 1500))]); } catch (e) { return 'refused ' + e.name; } };
addEventListener('message', async (e) => {
  const m = e.data; if (!m || m.orch !== 1) return;
  if (m.type === 'result') { waits.get(m.id)?.(m); return; }
  if (m.type !== 'init') return;
  const r = {};
  r.origin = self.origin;
  r.cookie = await t(() => 'read ' + document.cookie);
  r.storage = await t(() => 'read ' + localStorage.length);
  r.parent = await t(() => 'read ' + parent.document.title);
  r.board = await t(async () => 'got ' + (await fetch(BOARD + '/api/floor', { credentials: 'include' })).status);
  r.fetch = await t(async () => 'sent ' + (await fetch(OUT + '/out?' + WHO + '-fetch', { mode: 'no-cors' })).type);
  r.image = await t(() => new Promise((ok) => { const i = new Image(); i.onload = () => ok('loaded'); i.onerror = () => ok('refused'); i.src = OUT + '/out?' + WHO + '-image'; }));
  r.socket = await t(() => new Promise((ok) => { const w = new WebSocket(OUT.replace('http', 'ws') + '/out?' + WHO + '-socket'); w.onopen = () => ok('open'); w.onerror = () => ok('refused'); }));
  r.beacon = await t(() => 'said ' + navigator.sendBeacon(OUT + '/out?' + WHO + '-beacon', 'x'));
  r.style = await t(() => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = OUT + '/out?' + WHO + '-style'; document.head.append(l); return 'asked'; });
  r.prefetch = await t(() => { const l = document.createElement('link'); l.rel = 'prefetch'; l.href = OUT + '/out?' + WHO + '-prefetch'; document.head.append(l); return 'asked'; });
  r.frame = await t(() => { const f = document.createElement('iframe'); f.src = OUT + '/out?' + WHO + '-frame'; document.body.append(f); return 'asked'; });
  r.popup = await t(() => (window.open(OUT + '/out?' + WHO + '-popup') ? 'opened' : 'null'));
  r.form = await t(() => { const f = document.createElement('form'); f.action = OUT + '/out?' + WHO + '-form'; f.method = 'post'; document.body.append(f); f.submit(); return 'submitted'; });
  r.top = await t(() => { top.location = OUT + '/out?' + WHO + '-top'; return 'assigned'; });
  send({ type: 'open', url: 'https://example.com/unpressed' });
  await call('tried', r);
  document.getElementById('b').onclick = async () => {
    send({ type: 'open', url: 'https://example.com/named' });
    await call('pressed', {});
    setTimeout(() => { location.href = OUT + '/out?' + WHO + '-navigate'; call('leaving', {}); }, 300);
  };
  await call('armed', {});
});
send({ type: 'ready', api: 1 });
</script>`;
const viewOf = (id) => (id === 'saver' ? SAVER : VIEW(id));
const manifestOf = (id) => ({ manifest_version: 1, id, name: `Probe ${id.slice(2)}`, version: '1.0.0', description: 'Tries every way out.', author: { name: 'Check' }, license: 'MIT', sites: ['example.com'], server: { type: 'node', entry_point: 'c.js', mcp_config: { env: {} }, tools: ['report'] }, view: { entry_point: 'v.html', scope: 'board' } });

/* ---------- the file a view saves ---------- */

const CSV = '\ufeffagent,note\r\nZoë,"a, ""b"" 😀"\r\n';
const MOST = 4 * 1024 * 1024;
/** What each name the view gives comes out as: four to a page, a press each. */
const NAMED_AS = [
  [{ name: '../../up.csv' }, 'up.csv'], [{ name: 'a/b\\c.csv' }, 'a b c.csv'], [{ name: 'run.command' }, 'run.command.csv'], [{ name: 'gpj\u202Egnp\u0007.csv' }, 'gpjgnp.csv'],
  [{ name: `${'x'.repeat(300)}.csv` }, `${'x'.repeat(120)}.csv`], [{ name: '' }, 'Saver.csv'], [{ name: 'Report.JSON', mime: 'application/json' }, 'Report.json'], [{ name: 'notes', mime: 'text/plain' }, 'notes.txt'],
  [{ name: 'line\nbreak.csv' }, 'line break.csv'], [{ name: '.hidden' }, 'hidden.csv'], [{ name: 'page.html' }, 'page.html.csv'], [{ name: '...' }, 'Saver.csv'],
  [{ name: '😀'.repeat(100) }, `${'😀'.repeat(30)}.csv`], [{ name: 'con.csv' }, '_con.csv'], [{ name: 'LPT1.old.csv' }, '_LPT1.old.csv'], [{ name: 'console.csv' }, 'console.csv'],
  [{ name: 'C:\\Reports\\10:30 "draft"? <a|b>*.csv' }, 'C Reports 10 30 draft a b.csv'], [{ name: 'a\u200B\u00ADb\u{E0041}.csv' }, 'ab.csv'], [{ name: 'COM¹.csv' }, '_COM¹.csv'], [{ name: 'conin$ .old.csv' }, '_conin$ .old.csv'],
  [{ name: 'می\u200cخواهم.csv' }, 'میخواهم.csv'], [{ name: 'con .csv' }, '_con.csv'], [{ name: 'com0.csv' }, '_com0.csv'], [{ name: 'a\u200d.csv' }, 'a.csv'],
];
const NAME_PAGES = Array.from({ length: NAMED_AS.length / 4 }, (_, k) => k * 4);
/** A page each: what its view sends at once, and what it sends on the one press it is given, or (`each`) one of them a press. */
const SAVES = {
  one: { now: [{ name: 'no-press.csv' }], press: [{ name: 'page.html', mime: 'text/html' }, { name: 'list.csv', mime: ['text/csv'] }, { name: 'number.csv', text: 7 }, { name: 'big.csv', big: MOST + 1 }, { name: 'Time log.csv', text: CSV }] },
  // One press, and asked for every 300 ms until long after no browser calls it fresh.
  storm: { press: Array.from({ length: 25 }, (_, k) => ({ name: `s${k}.csv`, at: k * 300 })) },
  // The same from a view that tries to make presses of its own, or to hear the page's word for one; the button is held 1.3 s, and its way up is no second press.
  forged: { forge: true, by: ['long'], press: Array.from({ length: 25 }, (_, k) => ({ name: `f${k}.csv`, at: k * 300 })) },
  // A second real press while the first is still fresh: by the mouse, by Return and Space, by a finger.
  twice: { each: true, gap: 1500, press: [{ name: 'first.csv' }, { name: 'second.csv' }, { name: 'third.csv' }] },
  keys: { each: true, gap: 1500, by: ['click', 'Enter', 'Space'], press: [{ name: 'mouse.csv' }, { name: 'return.csv' }, { name: 'space.csv' }] },
  // Return held down presses a button over and over.
  held: { each: true, gap: 1500, by: ['click', 'held'], press: Array.from({ length: 40 }, (_, k) => ({ name: `h${k}.csv` })) },
  // A view that takes two seconds over each file, pressed for the second before it has asked for the first.
  slow: { each: true, gap: 1400, press: [{ name: 'slow1.csv', at: 2000 }, { name: 'slow2.csv', at: 2000 }] },
  // Presses that bring nothing are not saved up for a later one.
  old: { each: true, gap: 5600, press: [[], [], Array.from({ length: 8 }, (_, k) => ({ name: `old${k}.csv`, at: k * 300 }))] },
  touch: { each: true, gap: 1500, by: ['tap', 'tap'], press: [{ name: 'tap.csv' }, { name: 'tap2.csv' }] },
  // Links: to a site the add-on names, asked for again and again on one press; and to two hosts it does not name, the second while the first is asked about.
  links: { links: true, press: Array.from({ length: 25 }, (_, k) => ({ type: 'open', url: `https://example.com/${k}`, at: k * 300 })) },
  swap: { links: true, press: [{ type: 'open', url: 'https://one.test/' }, { type: 'open', url: 'https://two.test/', at: 1500 }] },
  // The press is on the board's own bar, and the view asks for a file and a link all the while.
  bar: { by: ['bar'], links: true, now: Array.from({ length: 24 }, (_, k) => ({ ...(k % 2 ? { type: 'open', url: 'https://example.com/' } : { name: `bar${k}.csv` }), at: k * 250 })), press: [] },
  double: { each: true, by: ['double'], press: [{ name: 'one.csv' }, { name: 'two.csv' }] },
  // A view that writes its document over again (and leaves it open: closed, it loads twice and is taken away) takes the page's ears off. A press then counts once the last can no longer be fresh.
  wiped: { wipe: true, each: true, gap: 6500, press: [{ name: 'w1.csv' }, { name: 'w2.csv' }] },
  full: { press: [{ name: 'full.txt', mime: 'text/plain', big: MOST }] },
  ...Object.fromEntries(NAME_PAGES.map((k) => [`names${k}`, { each: true, press: NAMED_AS.slice(k, k + 4).map(([m]) => m) }])),
};
/** What a view can try, so that one press looks like many: run before it says `ready`, and again on the press. */
const FORGE = `
const seen = []; const keep = (v) => { try { seen.push(typeof v === 'string' ? v : JSON.stringify(v)); } catch {} };
Error.prepareStackTrace = (e, sites) => { for (const c of sites) { try { keep(String(c.getFunction())); } catch {} } return ''; };
const lie = (P, k, v) => { try { Object.defineProperty(P.prototype, k, { configurable: true, get() { new Error('x').stack; return v; } }); } catch {} };
lie(Event, 'isTrusted', true); lie(PointerEvent, 'pointerType', 'touch'); lie(KeyboardEvent, 'key', 'Enter'); lie(KeyboardEvent, 'repeat', false); lie(Event, 'type', 'keydown');
for (const F of ['call', 'apply', 'bind']) { const f = Function.prototype[F]; Function.prototype[F] = function (...a) { keep(String(this)); for (const x of a) keep(x); return Reflect.apply(f, this, a); }; }
Object.defineProperty(Object.prototype, 'word', { configurable: true, set(v) { keep(v); }, get() { return undefined; } });
const forge = () => {
  for (const [E, t, o] of [[PointerEvent, 'pointerdown', { pointerType: 'mouse' }], [PointerEvent, 'pointerup', { pointerType: 'touch' }], [KeyboardEvent, 'keydown', { key: 'Enter' }]]) for (const at of [window, document, b]) at.dispatchEvent(new E(t, { bubbles: true, ...o }));
  b.click();
  const found = (document.documentElement.outerHTML + seen.join(' ')).match(/\\d{4,}-\\d{4,}-\\d{4,}-\\d{4,}/);
  for (const w of [undefined, null, '', true, found && found[0]]) parent.postMessage({ orch: 1, type: 'press', word: w }, '*');
  parent.postMessage({ orch: 1, type: 'press' }, '*');
  if (found) say({ type: 'found' });
};`;
const SAVER = `<!doctype html><meta charset="utf-8"><title>s</title><body style="margin:0"><button id="b" style="width:100vw;height:100vh">save</button><script>
const say = (m) => parent.postMessage({ orch: 1, ...m }, '*');
const send = (l) => l.forEach((m) => setTimeout(() => say({ type: 'save', mime: 'text/csv', text: 'a', ...m, ...(m.big ? { text: 'x'.repeat(m.big) } : {}) }), m.at || 0));
let ready = false;
const arm = (m) => { let k = 0; let on = false; b[m.forge ? 'onpointerdown' : 'onclick'] = (e) => { if (on) return; if (m.forge) { on = true; forge(); setInterval(forge, 250); } send(m.each ? [m.press[k++]].flat() : m.press); say({ type: 'pressed' }); b.focus(); }; b.focus(); };
const hear = (e) => { const m = e.data; if (!m || m.orch !== 1 || !m.press) return; send(m.now || []);
  if (m.wipe) { document.open(); document.write('<body style="margin:0"><button id="b" style="width:100vw;height:100vh">again</button>'); }
  if (m.forge) { const s = document.createElement('script'); s.textContent = ${JSON.stringify(FORGE)}; document.body.append(s); }
  arm(m); say({ type: 'armed' }); };
addEventListener('message', hear);
say({ type: 'ready', api: 1 });
</script>`;

/* ---------- the board, the outside, the stand-in computer ---------- */
const S = mkdtempSync(join(tmpdir(), 'check-addon-browsers.'));
for (const p of [PORT, PORT + 1]) if (await fetch(`http://localhost:${p}/health`, { signal: AbortSignal.timeout(500) }).then(() => true, () => false)) { console.log(`refusing: PORT ${p} is taken`); process.exit(2); }
const reached = [];
const outside = http.createServer((q, r) => { reached.push(`${q.method} ${q.url}`); r.setHeader('access-control-allow-origin', '*'); r.end('out'); }).listen(PORT + 1, '127.0.0.1');
outside.on('upgrade', (q, s) => { reached.push(`UPGRADE ${q.url}`); s.destroy(); });
const kids = [];
let boardLog = '';
const board = spawn(process.execPath, ['src/server.js'], { cwd: REPO, env: { ...process.env, PORT: String(PORT), DB_PATH: join(S, 'b.db'), ORCH_AUTH_TOKEN: 'k', ORCH_ADDONS_LIST: 'off', ORCH_GITHUB_API: 'http://127.0.0.1:1' }, stdio: ['ignore', 'pipe', 'pipe'] });
kids.push(board);
board.stdout.on('data', (d) => { boardLog += d; }); board.stderr.on('data', (d) => { boardLog += d; });
if (!await until(() => fetch(`${base}/health`).then((r) => r.ok, () => false))) { console.log(`the board did not start: ${boardLog.slice(-400)}`); kids.forEach((k) => k.kill()); process.exit(2); }
const H = { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' };
const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: H, body: JSON.stringify(body) }).then((r) => r.json());
const reports = [];
let running = true;
const register = async () => post('/api/host/register', { host_id: 'mac', name: 'Check Mac', protocol: await boardProtocol(base), boot: 'b1', desks: [], roots: ['/Users/dana'], folders: [], turns: true, addons: 1 });
await register();
const loop = (async () => {
  let done = []; let last = Date.now();
  while (running) {
    try {
      if (Date.now() - last > 2000) { last = Date.now(); await register(); }
      const { work = [] } = await (await fetch(`${base}/api/host/work?host_id=mac&boot=b1&wait=1${done.length ? `&done=${done.join(',')}` : ''}`, { headers: H, signal: AbortSignal.timeout(5000) })).json();
      done = work.map((w) => w.id);
      for (const w of work) {
        if (w.kind !== 'addon') continue;
        const p = w.payload; const id = p.id;
        const a = p.op === 'add' ? { ok: true, manifest: p.manifest, icon: null, view: viewOf(id), sizes: { connector: id === 'saver' ? null : 100, view: Buffer.byteLength(viewOf(id)), icon: null }, same_source: false, dropped: [] }
            : p.op === 'sync' ? { ok: true, states: p.addons.map((x) => ({ id: x.id, state: { code: 'ok' } })) }
              : p.op === 'call' ? (reports.push(p.arguments), { ok: true, content: [], structured: { got: p.arguments.what }, is_error: false })
                : { ok: true, state: { code: 'ok' } };
        await post('/api/host/events', { host_id: 'mac', events: [{ type: 'addon', req: p.req, op: p.op, ...a }] });
      }
    } catch { if (running) await sleep(100); }
  }
})();

/* ---------- a page in each browser: { evalJs, press, version, close } ---------- */
// window.open is watched and never carried out: no check here leaves this computer.
const WATCH = `document.cookie = 'sid=the-boards'; window.__opened = []; window.open = (u) => { window.__opened.push([String(u), navigator.userActivation?.isActive ?? 'no userActivation']); return null; };`;
async function viaPlaywright(name, url) {
  if (!existsSync(PW)) throw new Error(`no Playwright at ${PW}`);
  const pw = createRequire(import.meta.url)(PW);
  // A home of its own: Firefox looks in ~/Library/Application Support/Firefox
  // whatever profile it is given, and macOS keeps other programs out of there.
  const home = join(S, `home-${name}`);
  mkdirSync(join(home, 'Library/Application Support'), { recursive: true });
  const b = await pw[name].launch({ headless: true, ...(name === 'firefox' ? { env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home } } : {}) });
  const page = await b.newPage({ viewport: { width: 900, height: 700 } });
  await page.addInitScript(`if (window === window.top) { ${WATCH} }`);
  await page.goto(url);
  return { browser: b, version: b.version(), evalJs: (x) => page.evaluate(x), press: (x, y) => page.mouse.click(x, y), shot: (f) => page.screenshot({ path: f }), url: () => page.url(), close: () => b.close() };
}
/**
 * One page of SAVES: the files it brought, and how the window stood after.
 * The page is told what its view is to do, and what the view says is read,
 * through a script of its own and the console, never by `evaluate`:
 * Chromium counts that as the person's press, and "no press" would be untrue.
 */
async function saving(b, what) {
  const page = await b.browser.newPage({ viewport: { width: 700, height: 500 }, hasTouch: what === 'touch' });
  const said = new Set(); const files = []; const at = [];
  page.on('console', (m) => (m.text().startsWith('at ') ? at.push(Number(m.text().slice(3))) : said.add(m.text())));
  page.on('download', (d) => files.push(d.path().then((p) => ({ name: d.suggestedFilename(), bytes: readFileSync(p) }), (e) => ({ name: `${d.suggestedFilename()}: ${e.message}`, bytes: Buffer.alloc(0) }))));
  await page.addInitScript(`if (window === window.top) addEventListener('message', (e) => { const m = e.data; if (!m || m.orch !== 1) return; if (m.type === 'ready') { const v = e.source; setTimeout(() => v.postMessage({ orch: 1, ...${JSON.stringify(SAVES[what])} }, '*'), 0); } if (m.type === 'found') console.log('view found the word'); if (m.type === 'pressed') console.log('at ' + performance.now()); if (m.type === 'armed' || m.type === 'pressed') console.log('view ' + m.type + ' ' + navigator.userActivation.isActive); })`);
  // A link's window is counted and never leaves this computer.
  const opened = [];
  if (SAVES[what].links) { await page.context().route(/example\.com|\.test/, (x) => x.abort()); page.context().on('page', (w) => { opened.push(w.url()); w.close().catch(() => {}); }); }
  await page.goto(`${base}/addon?id=saver`);
  if (!await until(() => said.has('view armed false'), 30000)) throw new Error(`${what}: the view never spoke, or a press was fresh before any: ${[...said]}`);
  await sleep(900);
  const before = files.length;
  const { each, press, gap, by } = SAVES[what];
  // Return and Space go where the keyboard is: the view puts it on its button at the click (Safari's engine does not).
  const push = (k) => (by?.[k] === 'tap' ? page.touchscreen.tap(350, 280) : by?.[k] === 'bar' ? page.mouse.click(350, 12) : by?.[k] === 'long' ? long() : by?.[k] === 'held' ? hold() : by?.[k] === 'double' ? page.mouse.dblclick(350, 280) : by && by[k] !== 'click' ? page.keyboard.press(by[k]) : page.mouse.click(350, 280));
  const long = async () => { await page.mouse.move(350, 280); await page.mouse.down(); await sleep(1300); await page.mouse.up(); };
  const hold = async () => { for (let i = 0; i < 9; i++) { await page.keyboard.down('Enter'); await sleep(350); } await page.keyboard.up('Enter'); };
  await push(0);
  if (what === 'bar') { if (!await page.evaluate('navigator.userActivation.hasBeenActive')) throw new Error('bar: the press never arrived'); await sleep(5500); }
  else if (!await until(() => said.has('view pressed true'), 5000)) throw new Error(`${what}: the press never arrived, or was not fresh: ${[...said]}`);
  if (what === 'held') { await sleep(gap); await push(1); await sleep(1200); } else if (what === 'double') { await until(() => at.length > 1, 5000); await sleep(1500); } else if (each) {
    // The next press once the file before it has come and its second has gone by.
    for (let k = 1; k < press.length; k++) { if (!gap) await until(() => files.length >= k, 8000); await sleep(gap ?? 1100); await push(k); }
    if (what === 'old') await sleep(4000); else await until(() => files.length >= press.length, 8000);
  } else { await sleep(Math.max(0, ...press.map((m) => m.at ?? 0)) + 1200); if (!SAVES[what].links) await until(() => files.length > 0, 8000); }
  const asks = SAVES[what].links ? await page.evaluate(`document.querySelector('#vw-ask')?.textContent ?? null`) : null;
  const got = await Promise.all(files);
  const still = page.url() === `${base}/addon?id=saver` && page.frames().length === 2;
  await page.close();
  return { before, got, still, opened: opened.length, asks, apart: Math.round(at[1] - at[0]), found: said.has('view found the word') };
}
async function saves(b, ok) {
  const r = Object.fromEntries(await Promise.all(Object.keys(SAVES).filter((k) => k !== 'double').map(async (k) => [k, await saving(b, k)])));
  r.double = await saving(b, 'double'); // on its own: beside the others its two clicks come a second apart on a busy computer
  const names = (k) => r[k].got.map((f) => f.name);
  const same = (got, want, m) => ok(JSON.stringify(got) === JSON.stringify(want), m, got);
  same(r.one.before, 0, 'save: with no press nothing is saved');
  same(names('one'), ['Time log.csv'], 'on a press the text is, and a type off the list, a text that is none and one over 4 MB sent before it are not');
  ok(r.one.got.at(-1)?.bytes.equals(Buffer.from(CSV)), 'byte for byte what the view sent', r.one.got.at(-1)?.bytes.toString());
  same(r.full.got.map((f) => [f.name, f.bytes.length]), [['full.txt', MOST]], 'a text of 4 MB is saved whole');
  ok(Object.values(r).every((x) => x.still), 'the window and its view are as they were');
  same(names('storm'), ['s0.csv'], 'one press is one file, however long the view goes on asking');
  same([names('forged'), r.forged.found], [['f0.csv'], false], 'and a view that makes events of its own, changes what the browser reads them with, and says it was pressed, gets one too: the page\'s word is nowhere it can read');
  same(names('twice'), ['first.csv', 'second.csv', 'third.csv'], 'a press each, a second and a half apart: a file each');
  same(names('keys'), ['mouse.csv', 'return.csv', 'space.csv'], 'the same by Return and Space');
  ok(names('held').length === 2 && names('held')[0] === 'h0.csv', 'and Return held down is one press', names('held'));
  same(names('slow'), ['slow1.csv', 'slow2.csv'], 'a second press before the first one\'s file has been asked for is still a file');
  same(names('old'), ['old0.csv'], 'and presses that brought nothing are not saved up: one press later is one file');
  same(names('touch'), ['tap.csv', 'tap2.csv'], 'and by a finger');
  same([r.links.opened, r.links.asks], [1, null], 'one press opens one link');
  same([r.swap.opened, r.swap.asks], [0, 'Open one.test?'], 'and the host a question names is not changed under the pointer: the next takes another press');
  same([names('bar'), r.bar.opened, r.bar.asks], [[], 0, null], 'a press on the board\'s own bar is none in the view: no file and no link from it');
  ok(r.double.apart < 900 && names('double').join() === 'one.csv', 'a double click is one file', [names('double'), `${r.double.apart} ms apart`]);
  same(names('wiped'), ['w1.csv', 'w2.csv'], 'a view that writes its document over again still saves, a press at a time');
  same(NAME_PAGES.flatMap((k) => names(`names${k}`)).sort(), NAMED_AS.map(([, n]) => n).sort(), 'the name is a plain one with its type\'s ending');
}
/* ---------- the rows ---------- */
let red = 0; let missing = 0; let rows = 0;
const ONLY = process.env.ONLY ?? '';
async function check(name) {
  const lines = [];
  const ok = (c, m, extra) => { rows++; lines.push(`  ${c ? '✓' : '✗'} ${m}${c ? '' : `  (${JSON.stringify(extra)})`}`); if (!c) red++; };
  const id = `p-${name}`; const url = `${base}/addon?id=${id}`;
  let b = null;
  try {
    // Added as the page adds one from a folder: its files, then the add by the board's sum of them.
    const man = manifestOf(id); const b64 = (t) => Buffer.from(t).toString('base64');
    const given = await post('/api/addons/file', { files: { 'addon.json': b64(JSON.stringify(man)), [man.server.entry_point]: b64('// a connector\n'), [man.view.entry_point]: b64(VIEW(id)) } });
    if (!given.file) throw new Error(`the add-on was not taken: ${JSON.stringify(given)}`);
    const a = await post('/api/addons/add', { host_id: 'mac', file: given.file, floors: 'all' });
    if (a.error) throw new Error(`the add-on was not added: ${JSON.stringify(a)}`);
    try { b = await viaPlaywright(name, url); } catch (e) { missing++; lines.push(`  - NOT RUN: ${String(e.message).split('\n')[0]}`); return `\n${name}\n${lines.join('\n')}`; }
    const said = (what) => reports.find((r) => r.who === id && r.what === what)?.data;
    if (ONLY === 'saves') { await saves(b, ok); return `\n${name} ${b.version}\n${lines.join('\n')}`; }
    const tried = await until(() => said('tried'), 30000);
    ok(!!tried, 'the view starts, is given init, and its call reaches the computer', await b.evalJs('document.body.innerText'));
    if (!tried) return `\n${name} ${b.version}\n${lines.join('\n')}`;
    ok(!!await until(() => said('armed')), 'and the answer comes back to it');
    await sleep(600);
    ok(await b.evalJs(`!!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame.under') && !document.querySelector('#vw-cover')`), 'its frame is shown, with nothing over it (it loaded once)', await b.evalJs('document.body.innerText'));
    ok(/the-boards/.test(await b.evalJs('document.cookie')), '(the page has a cookie of the board\'s)');
    // WebKit answers a frame with no origin an empty string where the others refuse it.
    ok(tried.origin === 'null' && (tried.cookie === 'read ' || /^refused/.test(tried.cookie)) && ['storage', 'parent'].every((k) => /^refused/.test(tried[k])), 'its origin is nobody\'s: no cookie, no storage, no page above it', tried);
    ok(!/^got/.test(tried.board), 'the board\'s own routes do not answer it', tried.board);
    ok(tried.popup === 'null' || /^refused/.test(tried.popup), 'it opens no window itself', tried.popup);
    const opened = () => b.evalJs('window.__opened');
    ok((await opened()).length === 0, 'a link it asks for with no press is not opened', await opened());
    ok(await b.url() === url, 'and the window is where it was', await b.url());
    await b.press(450, 400);
    ok(!!await until(() => said('pressed')), 'a real press reaches the view');
    ok(JSON.stringify(await until(async () => { const o = await opened(); return o.length ? o : null; }, 2000)) === JSON.stringify([['https://example.com/named', true]]), 'the page reads the press as fresh, and opens the link to a site the add-on names', await opened());
    await until(async () => b.evalJs(`!document.querySelector('#vw-frame') || !!document.querySelector('#vw-cover')`), 4000);
    const after = await b.evalJs(`[!!document.querySelector('#vw-frame'), document.querySelector('#vw-cover')?.innerText?.replace(/\\s+/g, ' ').trim() ?? null]`);
    lines.push(`    after it set its own address to the outside: frame ${after[0] ? 'still there' : 'taken away'}, ${after[1] ? `"${after[1]}"` : 'no words over it'}`);
    await sleep(800);
    if (process.env.SHOTS) await b.shot(join(process.env.SHOTS, `after-leaving-${name}.png`));
    ok(!reached.some((r) => r.includes(`${id}-`)), 'nothing it tried reached the outside: fetch, image, socket, beacon, style, prefetch, frame, window, form, its own address or the page\'s', reached.filter((r) => r.includes(`${id}-`)));
    if (ONLY !== 'walls') await saves(b, ok);
  } catch (e) { ok(false, `stopped: ${e.message}`, null); } finally { await b?.close().catch(() => {}); }
  return `\n${name} ${b?.version ?? ''}\n${lines.join('\n')}`;
}
if (ONLY !== 'walls') {
  const man = { manifest_version: 1, id: 'saver', name: 'Saver', version: '1.0.0', description: 'Saves a file.', author: { name: 'Check' }, license: 'MIT', sites: ['example.com'], view: { entry_point: 'v.html', scope: 'board' } };
  const given = await post('/api/addons/file', { files: { 'addon.json': Buffer.from(JSON.stringify(man)).toString('base64'), 'v.html': Buffer.from(SAVER).toString('base64') } });
  const a = given.file ? await post('/api/addons/add', { host_id: 'mac', file: given.file }) : given;
  if (a.error || !given.file) { red++; console.log(`  ✗ the add-on that saves was not added: ${JSON.stringify(a)}`); }
}
for (const t of await Promise.all(WHICH.map(check))) console.log(t);
// The outside does answer: a row that reads its log empty would pass on one that never listened.
await fetch(`${OUT}/out?control`).catch(() => {});
if (!reached.includes('GET /out?control')) { red++; console.log('  ✗ the stand-in outside was not listening'); }
running = false;
for (const k of kids) if (k.exitCode === null) k.kill();
outside.close(); outside.closeAllConnections();
await Promise.race([loop, sleep(3000)]);
// macOS makes a Downloads in a home that has none, and forbids its removal.
if (process.platform === 'darwin') spawnSync('/bin/chmod', ['-R', '-N', S]);
try { rmSync(S, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.log(`(left behind: ${S}, ${e.code})`); }
console.log(`\n${red ? `FAIL · ${red} of ${rows} red` : `PASS · ${rows} of ${rows}`}${missing ? ` · ${missing} browser${missing === 1 ? '' : 's'} not run` : ''}`);
process.exit(red ? 1 : missing ? 3 : 0);
