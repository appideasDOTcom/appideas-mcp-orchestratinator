#!/usr/bin/env node
/**
 * Add-ons on the page (0.20; contract board.addons, and the designer's
 * SPEC.md v3.1 for every word): the one Add-ons screen in Settings with the
 * public list on it, its cards, adding one in one step, a zip or a folder,
 * an update, an add-on that is signed in to,
 * the header icon, a view's window and its message API, and an add-on's
 * tool on a permission.
 *
 *   run-check-addons.sh <dir>                # the whole fixture; see there
 *   PARTS=setup,box run-check-addons.sh …    # only these parts (PART, below)
 *
 * One real board on a scratch DB. The owner's computers are stand-in hosts
 * in this process, over the real /api/host/* routes: they register, take
 * work, and answer every `addon` item (add, sync, check, secret, forget,
 * remove, call). What a host is handed is how the check reads what the page
 * really sent. A zip and a folder are real ones on this disk, and reach the
 * page through the browser's own file input and its own drag and drop.
 *
 * The view is a fixture of this file's own (VIEW): it reports what it is
 * told and what it can reach by calling its own add-on's `report` tool, so
 * its words reach the check the only way a view's can, through the page
 * and the board to the host. It takes orders the same way (`next`), and
 * has buttons at known places for the things that need a person's press.
 *
 * A second local server (PROBE) is another origin: whatever the frame tries
 * to send out would arrive there, and its request log is read.
 *
 * The public list is a stand-in that same server answers under /list (LS):
 * the runner starts the board under test with ORCH_ADDONS_LIST at it, on
 * 127.0.0.1, and every other board with `off`, so nothing here asks GitHub.
 * Every request for it is kept apart from the probe's log, and the rows
 * count them. A computer's "download" of a listed add-on is the stand-in
 * host's `listed`. The board keeps a read of the list for ten minutes and
 * no route lets it go, so where the list must change under the page the
 * check has the board asked for an add-on its copy does not hold (relist),
 * which is how a real board comes to read it again.
 *
 * A sign-in is the board's own routes and states, and a stand-in for the
 * rest: the computer that would open the service's page opens nothing, and
 * is told how the sign-in ended (signEnds).
 *
 * A stand-in computer says of each add-on what it is really missing (the
 * first needed setting it was not given, the first needed key it has not
 * kept) unless the check has told it to say something else: a line read off
 * the page is then one the board gave after the computer's own answer.
 *
 * Some refusals cannot be brought about in the time a check has (a computer
 * that says nothing costs the board 40 s) or only in a race with the page's
 * own reads (a computer that leaves between a read and a press). For those
 * the board's answer to the page's next request is given by the check, in
 * the contract's own shape (answerNext); each such row says so.
 *
 * Env: PARTS (which parts to run, all without it), DB_FILE (the board's
 * scratch database), PROBE_PORT, GUEST_BASE (a relay-hop.mjs signing as a
 * guest), BASE_BOARD (a board from the tree before this change, for
 * "nothing else on screen changed"; without it the reading recorded below
 * is used, and the row says so), BOARD_CONTAINER (what the board under test
 * was given as ORCH_BOARD_CONTAINER, so that a stand-in computer can be the
 * one the board's own update reaches), TEMPLATE_DIR (the add-ons template,
 * read only, for a picture of its view), NO_SHOTS=1 (no pictures) and
 * STOP_AT_RED=1 (end at the first red; or some words of a row, to end when
 * that one is red), both for a mutant's run.
 */
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { crc32, deflateRawSync } from 'node:zlib';
import { open, attach, targets } from './drive.mjs';
import { boardProtocol } from './board-protocol.mjs';
await import('../../../src/node-floor.js').catch((e) => { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; });

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(`${REPO}/package.json`);
const Database = require('better-sqlite3');
const { validateManifest } = await import(`${REPO}/src/addon-manifest.js`);
const { listEntry, LIST_PAGE } = await import(`${REPO}/src/addon-list.js`);
const { sumOf } = await import(`${REPO}/src/addon-file.js`);

const base = process.argv[2] ?? 'http://localhost:9980';
const shots = process.argv[3] ?? '/tmp';
const DB_FILE = process.env.DB_FILE;
const PROBE_PORT = Number(process.env.PROBE_PORT ?? 9982);
const GUEST_BASE = process.env.GUEST_BASE ?? null;
const BASE_BOARD = process.env.BASE_BOARD ?? null;
const CONTAINER = process.env.BOARD_CONTAINER || null;
const TEMPLATE_DIR = process.env.TEMPLATE_DIR && existsSync(`${process.env.TEMPLATE_DIR}/addon.json`) ? process.env.TEMPLATE_DIR : null;
const CDP = Number(process.env.ORCH_CDP_PORT);
const KEY = 'k';
const PARTS = (process.env.PARTS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
/** Whether a part of the check runs: every one, or those PARTS names. Each sets up what it needs, so any one runs alone. */
const PART = (name) => !PARTS.length || PARTS.includes(name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let fails = 0;
let total = 0;
/** For a mutant's run: end at the first red (1), or at the red of the row whose words hold this. */
const STOP_AT = process.env.STOP_AT_RED ?? '';
const ok = (cond, msg, extra = '') => { total++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) { fails++; if (STOP_AT && msg.includes(STOP_AT === '1' ? '' : STOP_AT)) { console.log(`\nFAIL · ${fails} of ${total} red, stopped there`); process.exit(1); } } return !!cond; };
const eq = (got, want, msg) => ok(JSON.stringify(got) === JSON.stringify(want), msg, `got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);

// What a wait that failed says: that its time ran out, or the page's own throw, which ends a wait at once (an expression
// reading a node the page has not made yet); then the words of the dialog on top (or the page), and a picture beside the others.
const until = (page, expr, what, timeout = 10000) => page.waitFor(expr, { timeout })
  .catch(async (e) => {
    const why = /^waitFor timed out/.test(e.message) ? `not in ${timeout / 1000} s` : e.message.split('\n')[0];
    await page.shot(`${shots}/STOPPED.png`).catch(() => {});
    throw new Error(`${what} — ${why}; on screen: ${String(await page.evalJs(`([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).innerText.slice(0, 400)`).catch(() => '?')).replace(/\s+/g, ' ')}`);
  });
const waitFor = async (fn, what, ms = 10000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`${what} — not in ${ms / 1000} s`); await sleep(60); } };
const J = (page, expr) => page.evalJs(`JSON.stringify(${expr})`).then((s) => (s === undefined ? undefined : JSON.parse(s)));
const text = (page, sel) => page.evalJs(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
const words = (page, sel) => page.evalJs(`(document.querySelector(${JSON.stringify(sel)})?.textContent ?? '').replace(/\\s+/g, ' ').trim()`);
const has = (page, sel) => page.evalJs(`!!document.querySelector(${JSON.stringify(sel)})`);
const seen = (page, sel) => page.evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; })()`);
/** Both themes of one thing: <name>-light.png and <name>-dark.png. The app's tab is shot whole, past the window's edge. */
const both = async (page, name, selector = null, opts = {}) => {
  if (process.env.NO_SHOTS) return;
  // The app's tab scrolls as a page, and a crop of a scrolled page is right only in the page's own coordinates (`beyond`): by the window's, it was of what stood higher up. The whole page has no room round it: the 16 it was given were all at its right.
  const tabs = selector !== null && await page.evalJs(`document.body.classList.contains('view-settings')`);
  for (const scheme of ['light', 'dark']) {
    await page.scheme(scheme);
    await sleep(150);
    await page.shot(`${shots}/${name}-${scheme}.png`, selector, { scale: 2, beyond: tabs, ...(selector === '#set-page' ? { pad: 0 } : {}), ...opts });
  }
  await page.scheme('light');
};

/* ---------- the board, by its own routes ---------- */

const api = async (path, body = undefined, method = body === undefined ? 'GET' : 'POST') => {
  const r = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
};
const rowOf = async (id) => (await api('/api/addons')).body.addons.find((a) => a.id === id) ?? null;
/** A floor, made as an agent makes one: an MCP connect and a message. */
async function makeFloor(channel, agent = 'dev') {
  const h = (sid) => ({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': channel, 'x-agent': agent, ...(sid ? { 'mcp-session-id': sid } : {}) });
  const i = await fetch(`${base}/mcp`, { method: 'POST', headers: h(), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'seed', version: '1' } } }) });
  const sid = i.headers.get('mcp-session-id'); await i.text();
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: h(sid), body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_message', arguments: { body: 'seed' } } }) });
  await r.text();
}
const db = DB_FILE ? new Database(DB_FILE) : null;

/* ---------- the second origin: whatever a frame sends out lands here ---------- */

const probe = { log: [] };
/**
 * The public list's stand-in, under /list on this server (the runner gives
 * the board http://127.0.0.1:<PROBE_PORT>/list as ORCH_ADDONS_LIST). `hits`
 * is every request it was sent; `mode` is 'ok' (the index), a number (that
 * status) or 'bad' (200 with a body that is not an index); `delay` holds
 * each answer (ms).
 */
const LS = { hits: [], index: { index: 1, addons: [] }, mode: 'ok', delay: 0 };
probe.server = http.createServer((req, res) => {
  if (req.url.startsWith('/list/')) {
    LS.hits.push({ method: req.method, url: req.url, headers: req.headers, at: Date.now() });
    const mode = LS.mode; const body = JSON.stringify(LS.index);
    setTimeout(() => {
      if (mode === 'ok') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(body); }
      else if (mode === 'bad') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"index":2,"addons":"none"}'); }
      else { res.writeHead(mode); res.end('no'); }
    }, LS.delay);
    return;
  }
  probe.log.push(`${req.method} ${req.url}`); res.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' }); res.end('probe');
});
probe.server.on('upgrade', (req, sock) => { probe.log.push(`UPGRADE ${req.url}`); sock.destroy(); });
await new Promise((res, rej) => { probe.server.once('error', rej); probe.server.listen(PROBE_PORT, '127.0.0.1', res); });
const PROBE = `http://localhost:${PROBE_PORT}`;

/* ---------- the fixture add-ons ---------- */

const svg = (d) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#5b7fb5" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${d}</svg>`;
const TOKEN = 'tok-7f3c9a1e55d24b0c-NEVER-ON-THE-PAGE';
const TOKEN2 = 'tok-second-11aa22bb33-NEVER-ON-THE-PAGE';
const TOKEN3 = 'tok-third-77cc88dd99-NEVER-ON-THE-PAGE';
const NAMED = `https://views.localhost:${PROBE_PORT}/named?data=1`;
const UNDER = `https://deep.under.views.localhost:${PROBE_PORT}/under`;
const OTHER = `https://other.localhost:${PROBE_PORT}/other?data=1`;
const PLAIN = `http://views.localhost:${PROBE_PORT}/plain-http`;

/**
 * The fixture view. Buttons at fixed places (the frame starts under the
 * 40 px bar): each is 220 × 40 at left 0, top 50·n. Everything it is told
 * and everything it tries is reported with its own `report` tool.
 */
const VIEW = `<meta charset="utf-8"><style>
  body { margin: 0; font: 13px sans-serif; } button { position: absolute; left: 0; width: 220px; height: 40px; }
  #s { position: absolute; left: 240px; top: 0; margin: 10px; }
</style>
<p id="s">Jira view <span id="n">0</span></p>
<button id="b0" style="top:0">open named</button>
<button id="b1" style="top:50px">open other</button>
<button id="b2" style="top:100px">open http</button>
<button id="b3" style="top:150px">open under named</button>
<button id="b4" style="top:200px">count</button>
<script>
const say = (m) => parent.postMessage({ orch: 1, ...m }, '*');
let n = 0; const waiting = new Map();
const call = (tool, args) => new Promise((res) => { const id = 'c' + (++n); waiting.set(id, res); say({ type: 'call', id, tool, arguments: args }); });
const report = (what, data) => call('report', { what, data });
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
let started = false; const inst = Math.random().toString(36).slice(2);
addEventListener('message', (e) => {
  const m = e.data; if (!m || m.orch !== 1) return;
  if (m.type === 'result') { const r = waiting.get(m.id); waiting.delete(m.id); if (r) r(m); return; }
  if (m.type === 'init') { report('init', { init: m, fromParent: e.source === parent, origin: self.origin, inst }); if (!started) { started = true; loop(); } return; }
  report(m.type, m);
});
const tried = (fn) => { try { const v = fn(); return v === undefined ? 'ok' : String(v).slice(0, 40); } catch (e) { return e.name; } };
async function probes(c) {
  const out = {};
  out.origin = self.origin;
  out.parentDoc = tried(() => parent.document.title);
  out.cookie = tried(() => document.cookie);
  out.storage = tried(() => localStorage.getItem('orch.view'));
  out.opened = tried(() => String(window.open('about:blank')));
  out.fetchBoard = await fetch(c.board + '/api/floor?from=view').then((r) => 'reached ' + r.status, (e) => e.name);
  out.fetchBoardRelative = await fetch('/api/floor?from=view-relative').then((r) => 'reached ' + r.status, (e) => e.name);
  out.fetchProbe = await fetch(c.probe + '/fetch', { mode: 'no-cors' }).then(() => 'reached', (e) => e.name);
  out.image = await new Promise((res) => { const i = new Image(); i.onload = () => res('loaded'); i.onerror = () => res('error'); i.src = c.probe + '/image.png'; setTimeout(() => res('nothing'), 2500); });
  out.socket = await new Promise((res) => { try { const w = new WebSocket(c.probe.replace('http', 'ws') + '/socket'); w.onopen = () => res('open'); w.onerror = () => res('error'); w.onclose = () => res('closed'); setTimeout(() => res('nothing'), 2500); } catch (e) { res(e.name); } });
  out.beacon = tried(() => navigator.sendBeacon(c.probe + '/beacon', 'x'));
  out.form = tried(() => { const f = document.createElement('form'); f.action = c.probe + '/form'; f.method = 'post'; document.body.append(f); f.submit(); });
  return out;
}
async function run(c) {
  if (c.do === 'echo') await report('echo', await call('search_issues', { q: c.q }));
  else if (c.do === 'five') await report('five', await Promise.all([1, 2, 3, 4, 5].map((k) => call('hold', { k }))));
  else if (c.do === 'fail') await report('fail', await call('search_issues', { fail: c.fail }));
  else if (c.do === 'timeout') { const t = Date.now(); const r = await call('hold', { never: true }); await report('timeout', { r, ms: Date.now() - t }); }
  else if (c.do === 'open') { say({ type: 'open', url: c.url }); await report('asked-open', { url: c.url }); }
  else if (c.do === 'open-every') { clearInterval(self.__every); self.__every = setInterval(() => { for (const u of c.urls) say({ type: 'open', url: u }); }, c.ms || 300); await report('opening-every', {}); }
  else if (c.do === 'open-stop') { clearInterval(self.__every); await report('open-stopped', {}); }
  else if (c.do === 'unknown') { say({ type: 'explode', x: 1 }); parent.postMessage({ orch: 2, type: 'open', url: c.url }, '*'); parent.postMessage('open ' + c.url, '*'); say({ type: 'call' }); await report('unknown-sent', {}); }
  else if (c.do === 'probe') { await report('probe', await probes(c)); }
  else if (c.do === 'leave') { await report('leaving', {}); location.href = c.to || (c.probe + '/navigated'); }
}
async function loop() {
  for (;;) {
    const r = await call('next', { inst });
    if (!r.ok) { await nap(1500); continue; }
    try { await run(r.structured || {}); } catch (e) { await report('threw', { message: String(e) }); }
  }
}
b0.onclick = () => say({ type: 'open', url: ${JSON.stringify(NAMED)} });
b1.onclick = () => say({ type: 'open', url: ${JSON.stringify(OTHER)} });
b2.onclick = () => say({ type: 'open', url: ${JSON.stringify(PLAIN)} });
b3.onclick = () => say({ type: 'open', url: ${JSON.stringify(UNDER)} });
b4.onclick = () => { document.getElementById('n').textContent = String(Number(document.getElementById('n').textContent) + 1); };
say({ type: 'ready', api: 1 });
</script>`;
/** Where button n of the fixture view is, in the window. */
const viewButton = (k) => ({ x: 110, y: 40 + 50 * k + 20 });

const JIRA = {
  manifest_version: 1, id: 'jira', name: 'Jira', version: '0.3.1', description: 'Find, file and move Jira issues from your floors.',
  author: { name: 'Dana Reyes', url: 'https://example.com/dana' }, icon: 'icon.svg', sites: ['atlassian.net', 'views.localhost'],
  user_config: {
    site: { type: 'string', title: 'Site', description: 'Your Jira site, as in northwind.atlassian.net', required: true },
    token: { type: 'string', title: 'API token', description: 'A token from your Atlassian account', sensitive: true, required: true, help_url: 'https://id.atlassian.com/manage-profile/security/api-tokens', help_label: 'Get a token' },
    limit: { type: 'number', title: 'Limit' },
    mode: { type: 'string', title: 'Mode', options: ['fast', 'thorough'] },
    verbose: { type: 'boolean', title: 'Verbose' },
  },
  server: { type: 'node', entry_point: 'connector.js', mcp_config: { env: { SITE: '${user_config.site}', TOKEN: '${user_config.token}' } }, tools: ['search_issues', 'check', 'next', 'report', 'hold'], check_tool: 'check' },
  view: { entry_point: 'view.html', scope: 'floor' },
};
// The one the Jira add-on has, and others drawn the same way: a ground of its own, edge to edge, with a drawing on it.
const JIRA_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect width="24" height="24" fill="#0C4E80"/><path d="M5.8 8.6l1.5 1.5L10 7.2M5.8 15.4l1.5 1.5L10 14" stroke="#F7943F"/><path d="M13 8.7h5.2M13 15.5h5.2" stroke="#fff"/></svg>';
const art = (ground, d) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect width="24" height="24" fill="${ground}" stroke="none"/>${d}</svg>`;
const TRELLO = {
  manifest_version: 1, id: 'trello', name: 'Trello', version: '1.2.0', description: 'Cards and lists for your agents.', author: { name: 'APPideas' },
  user_config: { key: { type: 'string', title: 'Key', sensitive: true }, secret: { type: 'string', title: 'Secret', sensitive: true } },
  server: { type: 'node', entry_point: 'connector.js', tools: ['list_cards'] },
};
const FILES = {
  manifest_version: 1, id: 'folder-viewer', name: 'Folder viewer', version: '0.1.0', description: 'Look through a folder in a window.', author: { name: 'APPideas' },
  icon: 'icon.svg', view: { entry_point: 'view.html', scope: 'board' },
};
const FILES_ICON = art('#b45309', '<path d="M6 16.8V7.5h4.2l1.5 1.8H18v7.5z"/>');
const MUTE = {
  manifest_version: 1, id: 'mute', name: 'Mute', version: '0.0.1', description: 'A window that never speaks.', author: { name: 'APPideas' },
  view: { entry_point: 'view.html', scope: 'board' },
};
const filler = (i, name) => ({
  manifest_version: 1, id: `more-${i}`, name, version: `1.0.${i}`, description: `${name} for your agents.`, author: { name: 'APPideas' },
  server: { type: 'node', entry_point: 'connector.js', tools: ['run'] }, sites: ['example.org'],
});
/** Add-ons as an author has them: a manifest, its icon and its view. The name is the folder's and the zip's. */
const GIVE = {
  jira: { manifest: JIRA, icon: JIRA_ICON, view: VIEW },
  trello: { manifest: TRELLO },
  'folder-viewer': { manifest: FILES, icon: FILES_ICON, view: '<p style="font:13px sans-serif;margin:12px">Folders</p><script>parent.postMessage({ orch: 1, type: "ready", api: 1 }, "*")</script>' },
  mute: { manifest: MUTE, view: '<p style="font:13px sans-serif;margin:12px">Says nothing.</p>' },
  'floor-notes': { manifest: { manifest_version: 1, id: 'floor-notes', name: 'Floor notes', version: '0.2.0', description: 'Notes kept for one floor.', author: { name: 'APPideas' }, view: { entry_point: 'view.html', scope: 'floor' } }, view: '<p style="font:13px sans-serif;margin:12px">A view.</p><script>parent.postMessage({ orch: 1, type: "ready", api: 1 }, "*")</script>' },
  ...Object.fromEntries(['Issue feed', 'Build status', 'Release notes', 'Time log', 'Glossary', 'Standup'].map((n, i) => [`more-${i + 1}`, { manifest: filler(i + 1, n) }])),
};
// The template's own files, as they are on disk, its manifest whole.
if (TEMPLATE_DIR) {
  const man = JSON.parse(readFileSync(`${TEMPLATE_DIR}/addon.json`, 'utf8'));
  GIVE.sample = { manifest: man, icon: man.icon ? readFileSync(`${TEMPLATE_DIR}/${man.icon}`, 'utf8') : undefined, view: readFileSync(`${TEMPLATE_DIR}/${man.view.entry_point}`, 'utf8') };
}
const fits = (f) => validateManifest(f.manifest, { connector: f.manifest.server ? 2000 : null, view: f.view == null ? null : Buffer.byteLength(f.view), icon: f.icon == null ? null : Buffer.byteLength(f.icon) });
for (const [name, f] of Object.entries(GIVE)) { const v = fits(f); if (!v.ok) throw new Error(`the fixture ${name} is not a manifest this tree takes: ${v.fault}`); }
/** An add-on's files, by name: what is in its folder, in its zip, and in a request made for it. */
const filesOf = (f) => ({
  'addon.json': JSON.stringify(f.manifest, null, 2),
  ...(f.manifest.server ? { [f.manifest.server.entry_point]: '// a connector\n' } : {}),
  ...(f.manifest.view ? { [f.manifest.view.entry_point]: f.view ?? '<p>a view</p>' } : {}),
  ...(f.manifest.icon ? { [f.manifest.icon]: f.icon ?? '' } : {}),
});
/** A real zip of these files (deflated), all inside `folder` when it is given, as GitHub's own "Download ZIP" is. */
function zipOf(files, { folder = '' } = {}) {
  const parts = []; const central = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text); const packed = deflateRawSync(data); const n = Buffer.from(folder + name);
    const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8); head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(crc32(data), 16); dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(at, 42);
    parts.push(head, n, packed); central.push(dir, n); at += 30 + n.length + packed.length;
  }
  const c = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(c.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, c, end]);
}
/** What a person has on their computer: real folders and real zips, in a scratch folder of this run's. */
const DISK = mkdtempSync(`${tmpdir()}/check-addons-give.`);
process.on('exit', () => rmSync(DISK, { recursive: true, force: true })); // 551 of them stood in $TMPDIR (2026-12-26)
const onDisk = (name, files) => { for (const [n, text] of Object.entries(files)) { const at = `${DISK}/${name}/${n}`; mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); } return `${DISK}/${name}`; };
const zipOnDisk = (name, files, opts) => { const at = `${DISK}/${name}.zip`; writeFileSync(at, zipOf(files, opts)); return at; };

/* ---------- the public list's fixture ---------- */

const PROGRAM = { server: { type: 'node', entry_point: 'connector.js', tools: ['run'] } };
const WINDOW = { view: { entry_point: 'view.html', scope: 'board' } };
const listed = (id, name, description, over = {}) => ({ manifest_version: 1, id, name, version: '1.0.0', description, author: { name: 'APPideas' }, ...over });
/**
 * Nine add-ons the list holds, by id. A name, a summary and an author as
 * long as a manifest may make them (40, 160 and 40) are Linear's: the row
 * has to hold all three.
 * Jira is the one the folder rows add, a version on: added from a folder,
 * it reads "Added" in the list whatever the list has.
 */
const LISTED = {
  calendar: listed('calendar', 'Calendar', 'See what is due on every floor this week.', { author: { name: 'Dana Reyes' }, icon: 'icon.svg', ...WINDOW }),
  changelog: listed('changelog', 'Changelog', 'Write release notes from merged work.', { ...PROGRAM }),
  future: listed('future', 'Future', 'Plans the quarter after next.', { compatibility: { orchestratinator: '>=9.1.0' }, ...WINDOW }),
  jira: { ...JIRA, version: '0.4.0' },
  linear: listed('linear', 'Linear issues, cycles and project boards', 'Find, file and move Linear issues, cycles and projects from each of your floors, with who is on what, what is late, and what changed since your agents last met.', { author: { name: 'The Linear Add-on Working Group at Acme.' }, ...PROGRAM, sites: ['linear.app'] }),
  notes: listed('notes', 'Notes', 'Keep notes beside your floors.', { ...PROGRAM, sites: ['example.org'], user_config: { folder: { type: 'string', title: 'Folder' }, key: { type: 'string', title: 'Key', sensitive: true } } }),
  pager: listed('pager', 'Pager', 'Page whoever is on call.', { author: { name: 'Dana Reyes' }, ...PROGRAM }),
  timer: listed('timer', 'Standup timer', 'Time a standup, floor by floor.', { ...WINDOW }),
  weather: listed('weather', 'Weather', 'The forecast where each computer is.', { ...PROGRAM, sites: ['example.org'] }),
};
const ICONS = { calendar: art('#0f766e', '<path d="M6.5 8h11v9.5h-11zM6.5 11h11M9.3 6.3v2.6M14.7 6.3v2.6"/>'), jira: JIRA_ICON };
const NINE = Object.keys(LISTED);
const EIGHT = NINE.filter((id) => id !== 'weather');
const namesOf = (ids, from = LISTED) => ids.map((id) => from[id].name).sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' }));
/** Jira as an add-on that is signed in to: its service has its own tools, so it runs no program and has no fields. */
const SIGNED = { ...listed('jira', 'Jira', 'Find, file and move Jira issues from your floors.', { version: '0.5.0', author: { name: 'Dana Reyes' }, icon: 'icon.svg' }), server: { type: 'remote', url: 'https://mcp.atlassian.com/v2/mcp', scopes: ['offline_access'], tools: ['getJiraIssue', 'searchJiraIssuesUsingJql'], everyday: ['getJiraIssue', 'searchJiraIssuesUsingJql'] }, sites: ['atlassian.com'] };
const QUIET_VIEW = '<p style="font:13px sans-serif;margin:12px">A listed view.</p><script>parent.postMessage({ orch: 1, type: "ready", api: 1 }, "*")</script>';
/** What a computer's download of a listed add-on finds. */
const download = (manifest, icon = ICONS[manifest.id]) => ({ manifest, ...(manifest.icon && icon ? { icon } : {}), ...(manifest.view ? { view: manifest.id === 'jira' ? VIEW : QUIET_VIEW } : {}) });
/** One entry of index.json as the list's own tools write it: the add-on's addon.json whole. The sum follows the manifest, so a changed one has another. */
const entryOf = (m, over = {}) => ({
  manifest: m, icon: m.icon ? ICONS[m.id] ?? null : null, path: `add-ons/${m.id}`, archive: `${m.id}-${m.version}.tgz`, size: 4096,
  sha256: createHash('sha256').update(JSON.stringify(m)).digest('hex'), ...over,
});
/** An index of these ids; `over` gives another manifest for an id (a newer version of it). */
const listIndex = (ids, over = {}) => ({ index: 1, addons: ids.map((id) => entryOf(over[id] ?? LISTED[id])) });
for (const id of NINE) if (!listEntry(entryOf(LISTED[id]))) throw new Error(`the list's fixture entry ${id} is not one this tree lists`);
if (LISTED.linear.description.length !== 160 || LISTED.linear.author.name.length !== 40 || LISTED.linear.name.length !== 40) throw new Error('the long row of the list\'s fixture is not 40, 160 and 40 characters');

/* ---------- a stand-in host ---------- */

const hosts = [];
/**
 * One of the owner's computers. `state` is what the check has told it to say
 * of an add-on (with none, it says what it is really missing: `honest`);
 * `delay` holds an op's answer (ms, by op); `refuse.secret` is a key store
 * that will not keep a key; `container` makes it the computer the board's
 * own update reaches; `seen` is every work item it was handed. `listed` is
 * what its download of a listed add-on finds, by id, or a function that
 * answers the add itself; an add from a file fetches the files at the
 * board's door, as a real host does, and `given` keeps what came.
 */
function makeHost(id, name, { addons = 1, container = null } = {}) {
  const H = { 'content-type': 'application/json', 'x-orchestratinator-key': KEY };
  const h = {
    id, name, addons, boot: `${id}-run-1`, desks: [], running: true, done: [], seen: [],
    state: {}, delay: {}, kept: {}, sources: {}, manifests: {}, fetched: [], given: [], reports: [], queue: [], nexts: [], holds: [], calls: [],
    callAnswer: null, away: false, quiet: false, last: 0, listed: {},
    container, synced: {}, refuse: {},
    signed: {}, opening: {}, signFault: null,
  };
  /** What this computer says of an add-on by itself: the first needed setting it was not given or key it has not kept, else ok. */
  const honest = (aid) => {
    if (h.manifests[aid]?.server?.type === 'remote' && !h.signed[aid]) return { code: h.opening[aid] ? 'signing_in' : 'needs_sign_in' };
    const config = h.manifests[aid]?.user_config ?? {};
    const given = h.synced[aid]?.settings ?? {};
    for (const [k, c] of Object.entries(config)) {
      if (!c.required) continue;
      if (c.sensitive ? !(h.kept[aid] ?? []).includes(k) : given[k] === undefined || given[k] === null || given[k] === '') return { code: 'needs_setting', field: k };
    }
    return { code: 'ok' };
  };
  // Of one that is signed in to, a state says whether it is.
  const stateOf = (aid) => ({ ...(h.state[aid] ?? honest(aid)), ...(h.manifests[aid]?.server?.type === 'remote' ? { signed_in: h.signed[aid] === true } : {}) });
  const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: H, body: JSON.stringify(body) }).then((r) => r.json()).catch((e) => ({ error: e.message }));
  // Away, it says nothing either: an answer it still owed would read as the computer being here.
  h.send = (events) => (h.away ? Promise.resolve({}) : post('/api/host/events', { host_id: id, events }));
  h.register = async () => post('/api/host/register', { host_id: id, name, protocol: await boardProtocol(base), boot: h.boot, desks: h.desks, roots: ['/Users/dana'], folders: [], turns: true, ...(h.addons ? { addons: h.addons } : {}), ...(h.container ? { board_container: h.container, supervised: true } : {}) });
  /** Told what to say of an add-on, it says it now; told null, it says what is true again. */
  h.says = (aid, state) => { if (state) h.state[aid] = state; else delete h.state[aid]; return h.send([{ type: 'addon-state', id: aid, state: stateOf(aid) }]); };
  /** How the sign-in that stands ends, as this computer says it: accepted, a no or the time run out (null), or a fault. */
  h.signEnds = (aid, how) => { h.opening[aid] = false; if (how === true) h.signed[aid] = true; return h.send([{ type: 'addon-state', id: aid, state: { ...stateOf(aid), ...(how && how !== true ? { signin_error: how } : {}) } }]); };
  h.ops = (op) => h.seen.filter((w) => w.kind === 'addon' && (!op || w.payload.op === op)).map((w) => w.payload);
  h.kinds = (kind) => h.seen.filter((w) => w.kind === kind);
  /** Tell the view what to do next: answered through its own `next` call. */
  h.order = (cmd) => { const wait = h.nexts.shift(); if (wait) wait(cmd); else h.queue.push(cmd); };
  h.reported = (what, from = 0) => h.reports.slice(from).filter((r) => r.what === what).map((r) => r.data);
  const addon = async (p) => {
    if (h.delay[p.op]) await sleep(h.delay[p.op]);
    if (p.op === 'add') {
      let f = null;
      let source = 'file';
      if (p.list) {
        source = `list:${p.id}`;
        f = h.listed[p.id] ?? null;
        if (typeof f === 'function') return f(p);
        if (!f) return { ok: false, error: 'list_unreachable', detail: 'The list answered 404.' };
      } else {
        const r = await fetch(`${base}/api/host/addon-files`, { method: 'POST', headers: H, body: JSON.stringify({ host_id: id, take: p.file.take }) });
        const files = (await r.json()).files;
        if (!r.ok) return { ok: false, error: 'take_gone' };
        h.given.push({ sum: p.file.sha256, right: sumOf(files) === p.file.sha256, names: files.map((x) => x.name) });
        const text = (n) => { const x = files.find((y) => y.name === n); return x ? Buffer.from(x.data, 'base64').toString('utf8') : null; };
        f = { manifest: p.manifest, icon: p.manifest.icon ? text(p.manifest.icon) : null, view: p.manifest.view ? text(p.manifest.view.entry_point) : null };
      }
      // Kept only when the board says so and its own note agrees, as a real host.
      const same = p.keep === true && h.sources[p.id] === source;
      const dropped = same ? [] : (h.kept[p.id] ?? []);
      if (!same) h.kept[p.id] = [];
      h.sources[p.id] = source;
      h.manifests[p.id] = f.manifest;
      return { ok: true, manifest: f.manifest, icon: f.icon ?? null, view: f.view ?? null, sizes: { connector: f.manifest.server ? 15 : null, view: f.view == null ? null : Buffer.byteLength(f.view), icon: f.icon == null ? null : Buffer.byteLength(f.icon) }, same_source: same, dropped };
    }
    if (p.op === 'forget') { h.kept[p.id] = p.keys ? (h.kept[p.id] ?? []).filter((k) => !p.keys.includes(k)) : []; return { ok: true }; }
    if (p.op === 'remove') { for (const m of [h.kept, h.sources, h.manifests, h.synced, h.state, h.signed, h.opening]) delete m[p.id]; return { ok: true }; }
    if (p.op === 'sync') { for (const a of p.addons) h.synced[a.id] = a; return { ok: true, states: p.addons.map((a) => ({ id: a.id, state: stateOf(a.id) })) }; }
    // A real one opens the service's page in this computer's browser; this one opens nothing.
    if (p.op === 'signin') { if (h.signFault) return { ok: false, error: h.signFault.code, host: h.signFault.host }; h.opening[p.id] = true; return { ok: true, open: true }; }
    if (p.op === 'check') return { ok: true, state: stateOf(p.id) };
    if (p.op === 'secret') {
      const r = await fetch(`${base}/api/host/addon-secret`, { method: 'POST', headers: H, body: JSON.stringify({ host_id: id, take: p.take }) });
      const body = await r.json();
      h.fetched.push({ status: r.status, values: body.values ?? null });
      if (!r.ok) return { ok: false, error: body.code };
      // Fetched, and then its own key store will not keep it.
      if (h.refuse.secret) return { ok: false, error: 'store_refused' };
      h.kept[p.id] = [...new Set([...(h.kept[p.id] ?? []), ...Object.keys(body.values)])];
      return { ok: true, set: Object.keys(body.values) };
    }
    if (p.op === 'call') {
      h.calls.push({ tool: p.tool, arguments: p.arguments, at: Date.now() });
      const done = (structured = null, content = []) => ({ ok: true, content, structured, is_error: false });
      if (p.tool === 'report') {
        // A window reloaded is a new view: orders go to it, and the one before it is let go.
        if (p.arguments?.what === 'init') { h.inst = p.arguments.data.inst; for (const give of h.nexts.splice(0)) give({ do: 'idle' }); }
        h.reports.push(p.arguments); return done();
      }
      if (p.tool === 'next') {
        if (p.arguments?.inst !== h.inst) { await sleep(700); return done({ do: 'idle' }); }
        const cmd = h.queue.shift() ?? await new Promise((res) => { const t = setTimeout(() => { h.nexts = h.nexts.filter((x) => x !== give); res({ do: 'idle' }); }, 12000); const give = (c) => { clearTimeout(t); res(c); }; h.nexts.push(give); });
        return done(cmd);
      }
      if (p.tool === 'hold') {
        if (p.arguments?.never) return null;
        return new Promise((res) => h.holds.push({ k: p.arguments?.k, go: () => res(done({ held: p.arguments?.k })) }));
      }
      if (h.callAnswer) return h.callAnswer(p);
      // The template's own tool, as its connector answers it.
      if (p.id === 'sample' && p.tool === 'echo') return done({ said: `Hello, ${p.arguments?.text ?? ''}` }, [{ type: 'text', text: `Hello, ${p.arguments?.text ?? ''}` }]);
      if (p.arguments?.fail) return { ok: true, content: [{ type: 'text', text: 'The token was not accepted.' }], is_error: true, state: { code: p.arguments.fail, ...(p.arguments.fail === 'refused' ? { field: 'token' } : {}) } };
      return done({ n: 2, q: p.arguments?.q ?? null }, [{ type: 'text', text: `found for ${p.arguments?.q}` }]);
    }
    return { ok: true };
  };
  // Its syncs and its keys one after the other, answers included, as a real
  // host's queue has them: side by side, a sync from before a key was kept
  // could be answered last, and the board then went on reading "needs its key".
  let line = Promise.resolve();
  const answer = (w) => (w.kind === 'addon' && ['sync', 'secret', 'forget'].includes(w.payload.op) ? (line = line.then(() => answerNow(w)).catch(() => {})) : answerNow(w));
  const answerNow = async (w) => {
    if (w.kind === 'addon') {
      const a = await addon(w.payload);
      if (a) await h.send([{ type: 'addon', req: w.payload.req, op: w.payload.op, ...a }]);
    }
    return null;
  };
  h.loop = (async () => {
    while (h.running) {
      try {
        // Away: nothing is asked of the board, as a computer that is off.
        if (h.away) { h.quiet = true; await sleep(80); continue; }
        h.quiet = false;
        if (Date.now() - h.last > 2000) { h.last = Date.now(); h.registered = await h.register(); }
        const done = h.done.splice(0);
        const r = await fetch(`${base}/api/host/work?host_id=${encodeURIComponent(id)}&boot=${h.boot}&wait=1${done.length ? `&done=${done.join(',')}` : ''}`, { headers: H });
        const { work = [] } = await r.json();
        // Each item on its own: a call the check holds must not hold the next one.
        for (const w of work) { h.seen.push(w); h.done.push(w.id); answer(w).catch(() => {}); }
      } catch { await sleep(100); }
    }
  })();
  h.stop = async () => { h.running = false; await h.loop; };
  hosts.push(h);
  return h;
}

/* ---------- the page, hooked ---------- */

// Every request a window makes and every answer it reads, from before the
// page's own scripts run: what was asked (and how often), and whether a
// secret ever came back.
const HOOK = `(() => { const f = window.fetch; window.__asked = []; window.__answers = []; window.__opened = []; window.__sent = []; window.__files = [];
  const wo = window.open; window.open = function (...a) { window.__opened.push(a); return wo.apply(this, a); };
  window.__stub = null;
  window.fetch = function (u, o) { const s = String(u && u.url ? u.url : u); window.__asked.push((o && o.method ? o.method : 'GET') + ' ' + s);
    if (o && typeof o.body === 'string' && /api\\/addons\\/(add|set)$/.test(s)) window.__sent.push([s.replace(/^.*api\\/addons\\//, ''), o.body]);
    if (o && /api\\/addons\\/file/.test(s)) window.__files.push([s.replace(/^.*api\\/addons\\//, ''), o.headers['content-type'], typeof o.body === 'string' ? Object.keys(JSON.parse(o.body).files).sort() : o.body.size]);
    if (window.__stub && window.__stub.rx.test(s)) { const st = window.__stub; window.__stub = null; return Promise.resolve(new Response(st.body, { status: st.status, headers: { 'content-type': 'application/json' } })); }
    const p = f.call(this, u, o); p.then((r) => { if (!/stream|events/.test(s)) r.clone().text().then((t) => window.__answers.push(s + ' ' + t), () => {}); }, () => {}); return p; }; })()`;
const APP_UA = `Object.defineProperty(navigator, 'userAgent', { value: navigator.userAgent + ' Electron/45.2.3 OrchestratinatorDesktop/0.20.0', configurable: true })`;
const asked = (page, rx) => page.evalJs(`window.__asked.filter((a) => ${rx}.test(a)).length`);
/** The board's answer to this page's next request for `rx`, given by the check (see the head of this file). */
const answerNext = (page, rx, status, body) => page.evalJs(`window.__stub = { rx: ${rx}, status: ${status}, body: ${JSON.stringify(JSON.stringify(body))} }; 'ok'`);
const refusedAs = (code, more = {}) => ({ error: code, code, ...more });
/** A window the page opened has no hook: this gives it the same one-answer stand-in (answerNext then works on it). */
const stubbable = (page) => page.evalJs(`(() => { if ('__stub' in window) return 'had'; window.__stub = null; const f = window.fetch;
  window.fetch = function (u, o) { const s = String(u && u.url ? u.url : u);
    if (window.__stub && window.__stub.rx.test(s)) { const st = window.__stub; window.__stub = null; return Promise.resolve(new Response(st.body, { status: st.status, headers: { 'content-type': 'application/json' } })); }
    return f.call(this, u, o); }; return 'ok'; })()`);
// A window brought forward by its person hears `focus` and reads its state then; a headless one is told so.
const forward = async (page) => { await page.front(); await page.evalJs(`window.dispatchEvent(new Event('focus')); 'ok'`); };
/** Every message this window hears on the add-ons channel between the board's windows, from now on. */
const hearAddons = (page) => page.evalJs(`(() => { window.__heard = []; window.__bc = new BroadcastChannel('orch.addons'); window.__bc.onmessage = (e) => window.__heard.push(e.data); return 'ok'; })()`);
/** The app's Add-ons tab: where the section stands (designer, 19440). */
const tabBox = (page) => J(page, `(() => { const s = document.querySelector('#set-addons'); const cs = getComputedStyle(s); const r = s.getBoundingClientRect(); return [cs.paddingTop, cs.marginLeft, cs.marginRight, Math.round(r.left), Math.round(window.innerWidth - r.right)]; })()`);
// Since OR-125 (0.20.7) the page gives the 28 and the section has no side
// margin of its own; it had 4 px while the page gave 24.
const TAB_BOX = ['2px', '0px', '0px', 28, 28];
/** Where the tab's heading stands: its words' baseline and its row's own height and floor (designer, 19467: it must not move when the first add-on is added). */
const headAt = (page) => J(page, `(() => { const h = document.querySelector('#set-addons .am-h'); const t = h.querySelector('.set-h'); const s = document.createElement('span'); s.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline'; t.append(s); const b = s.getBoundingClientRect().bottom; s.remove(); return [Math.round(b * 2) / 2, getComputedStyle(h).minHeight, Math.round(h.getBoundingClientRect().height * 2) / 2]; })()`);
const hooked = async (opts, ...more) => {
  const p = await open(opts);
  await p.beforeLoad(HOOK);
  for (const m of more) await p.beforeLoad(m);
  await p.goto(opts.base);
  await p.resize(1280, 900);
  return p;
};
const sections = (page) => J(page, `[...document.querySelectorAll('#set-body > .set-tool, #set-body > #set-updates')].map((s) => s.id || s.querySelector('.set-h')?.textContent.trim() || '(empty)')`);
const headerKinds = (page) => J(page, `[...document.querySelectorAll('#hdr-group > *')].map((b) => b.dataset.hpop ?? b.dataset.hkind ?? b.tagName)`);
const openSettings = async (page) => {
  await page.press('#open-settings');
  await until(page, `document.getElementById('settings-dlg').open && !!document.querySelector('#set-auto')`, 'Settings opens');
};
const closeSettings = async (page) => { await page.evalJs(`document.getElementById('settings-dlg').close()`); await sleep(100); };
const line = (page, id) => text(page, `#ao-ln-${id}`);
const lineIs = (page, id, want, timeout = 12000) => page.waitFor(`(document.querySelector('#ao-ln-${id}')?.textContent ?? '\\u0000') === ${JSON.stringify(want)}`, { timeout })
  .catch(async () => { throw new Error(`${id}'s line reads ${JSON.stringify(want)} — not in ${timeout / 1000} s; it reads ${JSON.stringify(await page.evalJs(`document.querySelector('#ao-ln-${id}')?.textContent ?? '(no line)'`).catch(() => '?'))}, and the board says ${JSON.stringify(await rowOf(id).then((r) => r && { on: r.on, floors: r.floors, all: r.all_floors, state: r.state, computer: r.computer }).catch(() => '?'))}`); });
/** What is inside an opened card, in order: each part by its label, then its last line ('end'). */
const bodyParts = (page, id) => J(page, `[...document.querySelectorAll('#ao-body-${id} .ao-f, #ao-body-${id} > .ac-end')].map((e) => e.querySelector(':scope > label, :scope > .l')?.textContent ?? 'end')`);
const tone = (page, id) => page.evalJs(`document.querySelector('#ao-ln-${id}').className.replace('ac-ln', '').trim()`);
/** What an installed card's foot offers before Settings, then the one line that was said about it. */
const acts = (page, id) => J(page, `[...document.querySelectorAll('#ao-ct-${id} button:not([data-ao="toggle"])'), ...document.querySelectorAll('#ao-${id} > .ac-top > .ac-say')].map((e) => e.textContent)`);
const note = (page, id, key = null) => page.evalJs(`document.querySelector('#ao-note-${id}${key ? `-${key}` : ''}')?.textContent ?? null`);
const noteIs = (page, id, key, want, timeout = 10000) => until(page, `(document.querySelector('#ao-note-${id}${key ? `-${key}` : ''}')?.textContent ?? null) === ${JSON.stringify(want)}`, `the line ${JSON.stringify(want)}`, timeout);
/** Is this element's ink the page's --text (and not --muted)? */
const inText = (page, sel) => page.evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const p = document.createElement('span'); p.style.color = 'var(--text)'; e.parentElement.append(p); const want = getComputedStyle(p).color; p.remove(); return getComputedStyle(e).color === want; })()`);
/** Where an element's own words stand: their baseline, in CSS px from the top of the window. */
const baseOf = (page, sel) => page.evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const s = document.createElement('span'); s.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline'; e.append(s); const b = s.getBoundingClientRect().bottom; s.remove(); return b; })()`);
/** Is a secret's value anywhere on a page: its markup, a field, an answer it was given, its storage. */
const holds = (page, secret) => page.evalJs(`(() => { const s = ${JSON.stringify(secret)};
  const inDom = document.documentElement.outerHTML.includes(s);
  const inField = [...document.querySelectorAll('input, textarea, select')].some((i) => String(i.value).includes(s));
  const inAnswers = window.__answers.some((t) => t.includes(s));
  const inStore = Object.keys(localStorage).some((k) => String(localStorage.getItem(k)).includes(s)) || Object.keys(sessionStorage).some((k) => String(sessionStorage.getItem(k)).includes(s));
  return JSON.stringify({ inDom, inField, inAnswers, inStore }); })()`).then(JSON.parse);
const CLEAN = { inDom: false, inField: false, inAnswers: false, inStore: false };
const cover = (page) => J(page, `[document.querySelector('#vw-cover .lw-empty-title')?.textContent ?? null, document.querySelector('#vw-cover button')?.textContent ?? null]`);
const coverIs = (page, want, timeout = 15000) => until(page, `document.querySelector('#vw-cover .lw-empty-title')?.textContent === ${JSON.stringify(want)}`, `the cover ${JSON.stringify(want)}`, timeout);
const barIs = (page, want, timeout = 15000) => until(page, `(document.querySelector('#vw-line')?.textContent ?? null) === ${JSON.stringify(want)}`, `the bar's line ${JSON.stringify(want)}`, timeout);
/** How far apart two colours are, as WCAG counts it, from the browser's own "rgb(r, g, b)". */
const contrast = (c1, c2) => {
  const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map((v) => { const x = Number(v) / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const [hi, lo] = [lum(c1), lum(c2)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** A window opened by the page keeps no record of what it opens: this gives it one. */
const noteOpens = (page) => page.evalJs(`(() => { if (window.__opened) return 'had'; window.__opened = []; const wo = window.open; window.open = function (...a) { window.__opened.push(a); return wo.apply(this, a); }; return 'ok'; })()`);
const LIST_RX = '/api\\/addons\\/list$/';
const HELD_RX = '/api\\/addons\\/list\\?held=1$/';
/** The board lets its copy of the list go, as a real one does: it is asked to read an add-on its copy does not hold, reads the list for it, and finds none. One request of the stand-in, which must be answering. */
const relist = async () => { const r = await api('/api/addons/add', { host_id: 'studio', list: 'zz-not-listed', sha256: 'a'.repeat(64) }); if (r.body?.code !== 'list_gone') throw new Error(`relist: the board answered ${r.status} ${JSON.stringify(r.body)}`); };
/** When the list's place was first seen being read, with its spinner, and with something else: ms on the page's own clock. */
const watchList = (page) => page.evalJs(`(() => { window.__al = { reading: null, spin: null, drawn: null };
  const see = () => { const t = performance.now(); const s = document.querySelector('#al-state[data-state="reading"]');
    if (s && window.__al.reading === null) window.__al.reading = t;
    if (s && s.querySelector('.pspin') && window.__al.spin === null) window.__al.spin = t;
    if (window.__al.reading !== null && window.__al.drawn === null && document.querySelector('#al-rows, #al-state:not([data-state="reading"])')) window.__al.drawn = t; };
  if (window.__alo) window.__alo.disconnect();
  window.__alo = new MutationObserver(see); window.__alo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true }); see(); return 'ok'; })()`);
/** The list's own state, drawn in the rows' place: [which, its words, its button, whether the spinner is drawn]; null with rows. */
const listState = (page) => J(page, `(() => { const s = document.querySelector('#al-state'); return s ? [s.dataset.state, s.querySelector(':scope > span:not(.pspin)')?.textContent ?? '', s.querySelector('button')?.textContent ?? null, !!s.querySelector('.pspin')] : null; })()`);
const listRows = (page) => J(page, `[...document.querySelectorAll('#al-rows .al-row')].map((r) => r.id.slice(7))`);
const rowsAre = (page, n, what = `the list has ${n} rows`, timeout = 15000) => until(page, `document.querySelectorAll('#al-rows .al-row').length === ${n}`, what, timeout);
/** What a row of the list has at its right, and under its summary. */
const rightOf = (page, id) => J(page, `(() => { const r = document.querySelector('#al-r-${id}'); const b = r?.querySelector('button'); return r ? [r.textContent.trim(), b ? (b.disabled ? 'held' : 'button') : (r.firstElementChild ? 'words' : null)] : null; })()`);
const underOf = (page, id) => J(page, `[...document.querySelectorAll('#al-row-${id} .al-under')].map((u) => [...u.children].map((c) => c.textContent))`);
const sentBy = (page) => J(page, `window.__sent.map(([to, body]) => [to, JSON.parse(body)])`);
const pressed = async (page, sel) => { await until(page, `(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && !e.disabled && e.getClientRects().length > 0; })()`, `${sel} is there to press`); await page.evalJs(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`); await page.press(sel); };


/* ---------- giving: the choosers, and a drop ---------- */

/**
 * The browser's own file choosers for one page, answered here: headless
 * Chrome would open none, and a person's is on their screen. `choose`
 * presses the button and hands the paths to the input the browser says the
 * chooser is for; `opened` counts them. A connection of its own, because
 * drive.mjs keeps no events.
 */
async function choosers(page) {
  const t = (await (await fetch(`http://localhost:${CDP}/json/list`)).json()).find((x) => x.id === page.targetId);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let n = 0; const out = new Map(); const waits = [];
  const c = { opened: [], close: () => ws.close() };
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (out.has(m.id)) { out.get(m.id)(m); out.delete(m.id); } if (m.method === 'Page.fileChooserOpened') { c.opened.push(m.params); waits.shift()?.(m.params); } };
  const cmd = (method, params = {}) => new Promise((r) => { out.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  await cmd('Page.enable');
  await cmd('Page.setInterceptFileChooserDialog', { enabled: true });
  c.open = async (sel) => {
    const got = new Promise((res, rej) => { waits.push(res); setTimeout(() => rej(new Error(`${sel} opened no file chooser in 8 s`)), 8000); });
    await pressed(page, sel);
    return got;
  };
  c.give = async (chooser, paths) => { const r = await cmd('DOM.setFileInputFiles', { files: [paths].flat(), backendNodeId: chooser.backendNodeId }); if (r.error) throw new Error(`setFileInputFiles: ${r.error.message}`); };
  c.choose = async (sel, paths) => { const o = await c.open(sel); await c.give(o, paths); return o; };
  return c;
}
/*
 * A place that is not on the screen is an error: a drop there reaches
 * nothing, and "nothing happened" would then be true of a broken page too.
 */
/** Files and folders of this disk dragged over a point (a selector's middle, or `{x, y}`), and let go there, by the browser's own drag. */
const pointOf = (page, at) => (typeof at === 'string' ? J(page, `(() => { const r = document.querySelector(${JSON.stringify(at)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 200), out: r.y + Math.min(r.height / 2, 200) > innerHeight || r.y + Math.min(r.height / 2, 200) < 0 }; })()`) : at);
const drag = async (page, type, paths, at) => { const p = await pointOf(page, at); if (p.out) throw new Error(`${at} is not on the screen to drop on (y ${Math.round(p.y)})`); const r = await page.cmd('Input.dispatchDragEvent', { type, x: p.x, y: p.y, data: { items: [], files: [paths].flat(), dragOperationsMask: 1 } }); if (r.error) throw new Error(`${type}: ${r.error.message}`); };
const drop = async (page, paths, at = '#ao-box', { held = null } = {}) => {
  await drag(page, 'dragEnter', paths, at);
  await drag(page, 'dragOver', paths, at);
  const during = held ? await held() : undefined;
  await drag(page, 'drop', paths, at);
  return during;
};

/* ---------- starting a part ---------- */

const FLOORS = ['data-pipeline', 'docs-site', 'mobile-app', 'site-rebuild'];
const S = {};
/** The board's state as a part wants it: nothing added, the four floors, the list as the check has it, and Studio Mac connected. */
async function fresh({ list = EIGHT, over = {}, floors = FLOORS } = {}) {
  for (const x of (await api('/api/addons')).body.addons) await api('/api/addons/remove', { id: x.id });
  const all = ((await api('/api/state')).body?.channels ?? []).map((c) => c.channel);
  for (const c of all.filter((x) => !floors.includes(x))) await api('/api/admin/channel/delete', { channel: c, confirm: c });
  const have = all.filter((x) => floors.includes(x));
  for (const c of floors) if (!have.includes(c)) await makeFloor(c);
  if (!S.host) { S.host = hosts.find((h) => h.id === 'studio') ?? makeHost('studio', 'Studio Mac', { container: CONTAINER }); }
  const h = S.host;
  Object.assign(h, { away: false, addons: 1, container: CONTAINER, refuse: {}, delay: {}, state: {}, signed: {}, opening: {}, signFault: null, last: 0 });
  for (const other of hosts) if (other !== h && other.running) { other.away = true; await waitFor(() => other.quiet, `${other.name} has stopped asking`); await sleep(300); db.prepare('DELETE FROM hosts WHERE host_id = ?').run(other.id); }
  for (const id of NINE) h.listed[id] = download(over[id] ?? LISTED[id]);
  await waitFor(async () => (await api('/api/addons')).body?.can_add?.some((x) => x.host_id === 'studio'), 'Studio Mac can take an add-on');
  LS.mode = 'ok'; LS.delay = 0; LS.index = listIndex(list, over);
  await relist();
  if (CONTAINER) await waitFor(async () => (await api('/api/addons')).body?.can_add?.some((x) => x.here), 'the board says Studio Mac is this computer');
  return h;
}
/** The app's Add-ons tab, on screen at the app's own width, its list drawn. */
const openTab = async (n = null) => {
  const p = await hooked({ base: `${base}/?settings=1&section=addons` }, APP_UA);
  await p.resize(920, 900);
  await p.scheme('light');
  await p.front();
  await until(p, `!!document.querySelector('#set-addons')`, 'the tab draws the section');
  if (n !== null) await rowsAre(p, n);
  return p;
};
const reload = async (p, n = null) => { await p.front(); await p.goto(`${base}/?settings=1&section=addons`); await until(p, `!!document.querySelector('#set-addons')`, 'the tab draws the section'); if (n !== null) await rowsAre(p, n); };
/** Settings in a browser at 1280, the Add-ons section scrolled into sight. */
const openBrowser = async (n = null) => {
  const p = await hooked({ base, view: 'board' });
  await p.scheme('light');
  await p.front();
  await until(p, `!!document.querySelector('.channel, main .empty')`, 'the board view draws');
  await openSettings(p);
  await until(p, `!!document.querySelector('#set-addons #ao-more')`, 'the section is drawn');
  await p.evalJs(`document.querySelector('#set-addons').scrollIntoView({ block: 'start' })`);
  if (n !== null) await rowsAre(p, n);
  return p;
};
/** An add-on given to the board by its own routes, as the page gives one: its files, then the add. */
const addFile = async (what, { host = 'studio', floors, settings } = {}) => {
  const f = typeof what === 'string' ? GIVE[what] : what;
  const files = Object.fromEntries(Object.entries(filesOf(f)).map(([n, t]) => [n, Buffer.from(t).toString('base64')]));
  const r = await api('/api/addons/file', { files });
  if (r.status !== 200) throw new Error(`could not give ${f.manifest.id}: ${JSON.stringify(r.body)}`);
  const ad = await api('/api/addons/add', { host_id: host, file: r.body.file, ...(floors === undefined ? {} : { floors }), ...(settings ? { settings } : {}) });
  if (ad.status !== 200) throw new Error(`could not add ${f.manifest.id}: ${JSON.stringify(ad.body)}`);
  return ad.body;
};
const addListed = async (id, { host = 'studio', floors, settings } = {}) => {
  const e = (await api('/api/addons/list')).body.list.find((x) => x.id === id);
  const ad = await api('/api/addons/add', { host_id: host, list: id, sha256: e.sha256, ...(floors === undefined ? {} : { floors }), ...(settings ? { settings } : {}) });
  if (ad.status !== 200) throw new Error(`could not add ${id}: ${JSON.stringify(ad.body)}`);
  return ad.body;
};

/** A yes or no's place: how many labels, the label's words, whether the box is in it at its left on the same line as a floor's is, and its ink. */
const YES = (sel) => `(() => { const f = document.querySelector('${sel}'); const l = f.querySelector('label'); const i = l.querySelector('input'); const w = document.createRange(); w.selectNodeContents(l.lastChild); const a = i.getBoundingClientRect(); const b = w.getBoundingClientRect(); const p = document.createElement('span'); p.style.color = 'var(--text)'; document.body.append(p); const ink = getComputedStyle(p).color; p.remove(); return [f.querySelectorAll('label, .l').length, l.textContent, i.type, Math.round(b.left - a.right), Math.abs((a.top + a.bottom) - (b.top + b.bottom)) <= 4, Math.round(a.left - f.getBoundingClientRect().left), getComputedStyle(l).color === ink]; })()`;
const YES_IS = [1, 'Verbose', 'checkbox', 8, true, 0, true];
/** Where the right column's words start inside an opened card, and where the words of a card in the grid's right column do. */
const COLUMNS = (open) => `(() => { const o = document.querySelector('${open}'); const g = o.closest('.ac-g'); const mid = g.getBoundingClientRect().left + g.getBoundingClientRect().width / 2; const two = o.querySelector('.ac-two').children; const c = [...document.querySelectorAll('.ac-g > .ac:not(.open)')].find((x) => x.getBoundingClientRect().left > mid); const at = (e) => Math.round(e.getBoundingClientRect().left * 2) / 2; return [two.length, at(two[1]) - at(c.querySelector('.ac-hd')), Math.round(two[1].getBoundingClientRect().left - two[0].getBoundingClientRect().right)]; })()`;

/* ---------- reading a setup ---------- */

const setupOpen = (page, id = null, timeout = 10000) => until(page, `!!document.querySelector('#as')${id ? ` && !!document.querySelector('#al-row-${id} #as, #ab-row-${id} #as, #ao-body-${id} #as')` : ''}`, `the setup${id ? ` of ${id}` : ''} is open`, timeout);
const setupGone = (page, timeout = 15000) => until(page, `!document.querySelector('#as')`, 'the setup is closed', timeout);
/** Its parts in order, the left column and then the right one: each by its label, a line by its id, then its foot. */
const setupParts = (page) => J(page, `[...document.querySelectorAll('#as .ao-f, #as .as-say, #as-ft')].map((e) => e.querySelector(':scope > label, :scope > .l')?.textContent ?? e.id)`);
const setupFoot = (page) => J(page, `[document.querySelector('#as-ver').textContent, ...[...document.querySelectorAll('#as-ft button')].map((b) => [b.textContent, b.disabled])]`);
const setupDoes = (page) => J(page, `[...document.querySelectorAll('#as-does li')].map((l) => l.textContent.replace(/\\s+/g, ' ').trim())`);
const setupFloors = (page) => J(page, `[...document.querySelectorAll('#as-f--floors label')].map((l) => [l.textContent.trim(), l.querySelector('input').checked, l.querySelector('input').disabled])`);
const setupNote = (page) => J(page, `document.querySelector('#as-note span')?.textContent ?? null`);
const focusOn = (page) => page.evalJs(`document.activeElement?.id || document.activeElement?.tagName`);
const focusIs = (page, id, timeout = 6000) => until(page, `document.activeElement?.id === ${JSON.stringify(id)}`, `the focus on #${id}`, timeout);
const value = (page, sel) => page.evalJs(`document.querySelector(${JSON.stringify(sel)})?.value ?? null`);
const lineUnder = (page) => J(page, `document.querySelector('#ao-refusal span')?.textContent ?? null`);
const refusedIs = (page, want, timeout = 10000) => until(page, `(document.querySelector('#ao-refusal span')?.textContent ?? null) === ${JSON.stringify(want)}`, `the line ${JSON.stringify(want)} under the box`, timeout);
const moreHead = (page) => J(page, `[document.querySelector('#ao-more-h')?.textContent ?? null, document.querySelector('#set-addons .bld-total')?.textContent.trim() ?? null]`);
/** Two seconds of the page's own redraws, and whatever they would undo. */
const redraws = (page) => page.evalJs(`(async () => { for (let i = 0; i < 4; i++) { document.getElementById('refresh-now')?.click(); aoDraw(); await new Promise((r) => setTimeout(r, 400)); } })()`);
/** How many columns a grid of cards has, by where its cards stand. */
const cols = (page, g = '#al-rows') => J(page, `new Set([...document.querySelectorAll('${g} > .ac:not(.open)')].map((c) => Math.round(c.getBoundingClientRect().left))).size`);
/** Whether, in every grid row, the cards' feet end on one line. */
const feet = (page, g = '#al-rows') => page.evalJs(`(() => { const by = new Map(); for (const c of document.querySelectorAll('${g} > .ac:not(.open)')) { const t = Math.round(c.getBoundingClientRect().top); const f = c.querySelector(':scope > .ac-ft').getBoundingClientRect(); by.set(t, [...(by.get(t) ?? []), Math.round(f.top) + ' ' + Math.round(f.bottom)]); } return by.size > 1 && [...by.values()].some((l) => l.length > 1) && [...by.values()].every((l) => new Set(l).size === 1); })()`);
const typeIn = async (page, sel, t) => { await page.evalJs(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`); await page.press(sel); await page.evalJs(`document.querySelector(${JSON.stringify(sel)}).select?.()`); await page.type(t); };
const settle = (page) => page.evalJs(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r('ok'))))`);
const JIRA_ADDED = "An add-on called Jira is already added.";
const DOES_JIRA = ['Runs a program on this computer', 'Adds tools for your agents', 'Says it connects to atlassian.net, views.localhost', 'Adds a window'];
/** "Learn more", as it stands: [its words, address and target; underlined, its size and ink; its left edge against the headings'; how far under what is over it; whether anything of the section is under it]. */
const learn = (page) => J(page, `(() => { const e = document.querySelector('#ao-learn'); if (!e || !e.getClientRects().length) return null;
  const r = e.closest('.ao-more').getBoundingClientRect(); const l = e.getBoundingClientRect(); const over = e.closest('.ao-more').previousElementSibling; const o = (over.querySelector('.ad') ?? over).getBoundingClientRect();
  const body = document.querySelector('#set-ao-body'); const cs = getComputedStyle(e); const p = document.createElement('span'); p.style.color = 'var(--text)'; body.append(p); const ink = getComputedStyle(p).color; p.remove();
  return [e.textContent, e.getAttribute('href'), e.target, e.rel, cs.textDecorationLine, cs.fontSize, cs.color === ink, Math.round(l.left - body.getBoundingClientRect().left), Math.round(r.top - o.bottom), body.lastElementChild === e.closest('.ao-more')]; })()`);
const LEARN = ['Learn more', 'https://github.com/appideasDOTcom/orchestratinator-add-ons', '_blank', 'noopener noreferrer', 'underline', '12.5px', true, 0, 14, true];
/* =====================================================================
 * The rest of the feature: Settings around it, an added row, the header,
 * a view's window, every state, Remove, a permission, and no floor
 * ===================================================================== */

if (PART('board')) {

await makeFloor('site-rebuild');
// No computer yet: the first rows are a board nobody has connected one to.

/* ---------- with none added ---------- */

console.log('\nwith none added: one row in Settings, and nothing else');
const a = await hooked({ base, view: 'board' });
await until(a, `!!document.querySelector('.channel, main .empty')`, 'the board view draws');
await sleep(2500);
// The reading of the tree before this change, recorded 2026-12-24 at its
// base (HEAD ec916a2 with the board half): an empty #hdr-group, and these
// sections behind ⚙ on a board as Docker runs it.
const RECORDED = { header: [], sections: ['set-auto', 'set-floors', 'set-away', 'set-buildings', 'set-updates', 'Export a backup', 'Recover from a backup'] };
let before = RECORDED;
if (BASE_BOARD) {
  const b0 = await open({ base: BASE_BOARD, view: 'board' });
  await until(b0, `!!document.querySelector('.channel, main .empty')`, 'the base tree\'s board view draws');
  await sleep(1500);
  const header = await headerKinds(b0);
  await b0.press('#open-settings');
  await until(b0, `document.getElementById('settings-dlg').open && !!document.querySelector('#set-auto')`, 'the base tree\'s Settings opens');
  before = { header, sections: await sections(b0) };
  await b0.close();
}
const how = BASE_BOARD ? 'as on a board from the tree before this change, run beside this one' : 'as recorded from the tree before this change (no BASE_BOARD given)';
eq(await headerKinds(a), before.header, `the header's icons are ${how}: no add-ons icon`);
eq(await asked(a, '/api\\/addons/'), 0, 'and the page has asked the board nothing about add-ons');
await both(a, 'header-none', 'header.topbar');
// A window low enough that the section is under the fold of Settings.
await a.resize(1280, 420);
await openSettings(a);
await until(a, `!!document.querySelector('#set-addons #ao-more') && window.__asked.some((x) => /api\\/addons/.test(x))`, 'the Add-ons section is drawn');
await sleep(400);
const withAddons = [...before.sections];
withAddons.splice(withAddons.indexOf('set-buildings') + 1, 0, 'set-addons');
eq(await sections(a), withAddons, `Settings' sections are ${how}, with Add-ons straight after Buildings`);
eq(await J(a, `[...document.querySelectorAll('#set-updates .set-check')].map((l) => l.textContent.replace(/\\s+/g, ' ').trim()).filter((s) => s.startsWith('Check for updates'))`),
  ['Check for updates — once a day, from GitHub, add-ons included. Off, the board contacts GitHub only when you press Check now or view the list of add-ons.'],
  'the hint beside Check for updates says the daily check reads the add-ons too, and what Off still leaves: Check now, and viewing the list of add-ons');
await sleep(4500);
eq([await asked(a, '/api\\/addons$/'), await asked(a, LIST_RX), LS.hits.length], [1, 0, 0], 'opening Settings read the add-ons once and with none added nothing reads them again (4.5 s); the list, out of sight, is asked for by nobody');
ok(await has(a, '#set-addons #ao-fold') && !(await has(a, '#set-addons .bld-total')) && !(await has(a, '#ao-add')), 'the section is open with its fold chevron, with no total and no +');
// Nothing has read the list yet, so the board has no copy to answer with: what it says is what its own request met.
LS.mode = 503;
await a.resize(1280, 900);
await a.evalJs(`document.querySelector('#ao-more').scrollIntoView({ block: 'center' })`);
await until(a, `!!document.querySelector('#al-state[data-state="unreachable"]')`, 'the list that cannot be reached');
eq([await listState(a), LS.hits.length, `${LS.hits[0].method} ${LS.hits[0].url}`, /^appideas-orchestratinator\/\d/.test(LS.hits[0].headers['user-agent'] ?? '')], [['unreachable', "Can't reach the list.", 'Try again', false], 1, 'GET /list/index.json', true],
  'scrolled into sight it is read, one request for index.json from the board; answered 503, it is "Can\'t reach the list." with Try again');
LS.mode = 'bad';
await pressed(a, '#al-again');
await until(a, `!!document.querySelector('#al-state[data-state="invalid"]')`, 'the list that cannot be read');
eq(await listState(a), ['invalid', "Can't read the list.", 'Try again', false], 'answered with something that is no index, "Can\'t read the list." with Try again');
LS.mode = 'ok';
LS.index = listIndex(EIGHT);
LS.delay = 1500;
await watchList(a);
await pressed(a, '#al-again');
await until(a, `!!document.querySelector('#al-state[data-state="reading"] .pspin')`, 'being read');
eq(await listState(a), ['reading', '', null, true], 'being read, the quiet spinner and no words');
await both(a, 'browser-list-reading', null);
await rowsAre(a, 8);
LS.delay = 0;
const firstRead = await J(a, 'window.__al');
ok(firstRead.spin - firstRead.reading >= 380 && firstRead.drawn > firstRead.spin, `with nothing drawn for its first 400 ms (the spinner came ${Math.round(firstRead.spin - firstRead.reading)} ms after the read began, on the page's own clock)`, JSON.stringify(firstRead));
await until(a, `!!document.querySelector('#al-cannot-0')`, 'why nothing can be added');
eq([await text(a, '#al-cannot-0'), await J(a, `document.querySelectorAll('[id^="al-get-"]').length`)], ['No computer is connected.', 0], 'on a board with no computer the list is there to read, under "No computer is connected.", with no Add');
await a.evalJs(`document.querySelector('#set-addons').scrollIntoView({ block: 'start' })`);
await both(a, 'browser-no-computer', null);
await closeSettings(a);

console.log('\nthe same from the floor view');
const f = await hooked({ base, view: 'floor', floor: 'site-rebuild' });
await until(f, `!!document.querySelector('#open-settings')`, 'the floor view draws');
await openSettings(f);
await until(f, `!!document.querySelector('#set-addons #ao-box')`, 'the Add-ons section is drawn from the floor view');
ok(true, 'Settings opened from the floor view has the section too');
await closeSettings(f);

console.log('\nthe desktop app\'s tab, with none: /?settings=1&section=addons');
const tab = await hooked({ base: `${base}/?settings=1&section=addons` }, APP_UA);
await until(tab, `!!document.querySelector('#set-addons #ao-box')`, 'the settings page draws the section alone');
eq(await sections(tab), ['set-addons'], 'the page is the Add-ons section and no other');
ok(!(await has(tab, '#ao-fold')), 'the section does not fold in the tab');
await rowsAre(tab, 8);
eq(await tabBox(tab), TAB_BOX, 'on the app\'s tab the section has 2 px over its heading and no side margin of its own: its edges stand at 28');
const headNone = await headAt(tab);
await both(tab, 'tab-no-computer', '#set-page');
const general = await hooked({ base: `${base}/?settings=1&section=general` }, APP_UA);
await until(general, `!!document.querySelector('#set-auto')`, 'the General tab draws');
ok(!(await has(general, '#set-addons')) && await asked(general, '/api\\/addons/') === 0, 'the app\'s General tab has no Add-ons section and asks nothing about them');
eq(await J(general, `(() => { const e = document.querySelector('#set-body > :first-child'); const cs = getComputedStyle(e); return [cs.marginLeft, cs.marginRight, e.matches('.set-addons')]; })()`), ['0px', '0px', false], 'and its first section stands where it did: the Add-ons tab\'s rule is that tab\'s alone');
await general.close();

if (GUEST_BASE) {
  console.log('\na guest: nothing, not even the heading');
  const g = await hooked({ base: GUEST_BASE, view: 'floor' });
  await until(g, `!!document.querySelector('#open-settings')`, 'the guest\'s page draws');
  await sleep(1500);
  await g.press('#open-settings');
  await until(g, `document.getElementById('settings-dlg').open && !!document.querySelector('#set-auto')`, 'the guest\'s Settings opens');
  await sleep(1500);
  ok(!(await has(g, '#set-addons')) && !/Add-ons/.test(await text(g, '#set-body')), 'a guest\'s Settings has no Add-ons section, not even the heading');
  eq(await asked(g, '/api\\/addons/'), 0, 'and the guest\'s page never asks for the list');
  const gl = await fetch(`${GUEST_BASE}/api/addons`);
  const gw = await fetch(`${GUEST_BASE}/addon?id=jira`);
  eq([gl.status, gw.status, gw.headers.get('content-security-policy')], [403, 403, "frame-src 'self'"], 'the board refuses a guest the list and the window (403), the window\'s refusal with its header');
  await g.close();
  // The one place the section could be a guest's whole page: the app's Add-ons tab.
  // (In the dialog a guest's Settings is its browser's own two rows, with no place for it.)
  const gt = await hooked({ base: `${GUEST_BASE}/?settings=1&section=addons` }, APP_UA);
  await until(gt, `window.__asked.some((x) => /api\\/state/.test(x)) && !!document.querySelector('#set-page')`, 'the guest\'s settings page has read the board');
  await sleep(2500);
  ok(!(await has(gt, '#set-addons')) && (await words(gt, '#set-page')) === '', 'the app\'s Add-ons tab, opened by a guest, is empty: no section and no heading', await words(gt, '#set-page'));
  eq(await asked(gt, '/api\\/addons/'), 0, 'and it asks nothing about add-ons either');
  await gt.close();
} else console.log('\n(no GUEST_BASE: the guest rows were not run)');

/* ---------- a computer connects, and adding one with one floor ---------- */

console.log('\na computer connects while the list is on screen');
const hitsBefore = LS.hits.length;
await tab.front();
await rowsAre(tab, 8);
await sleep(700);
const tabAsked = await asked(tab, LIST_RX);
const studio = makeHost('studio', 'Studio Mac', { container: CONTAINER });
const S = studio;
for (const id of NINE) studio.listed[id] = download(LISTED[id]);
await until(tab, `!document.querySelector('#al-cannot-0') && document.querySelector('#al-get-jira')?.textContent === 'Add'`, 'the line goes and Add appears', 25000);
eq([LS.hits.length, await asked(tab, LIST_RX)], [hitsBefore, tabAsked], 'by itself the line goes and Add appears on the rows, and neither the page nor the board has asked for the list again');

console.log('\nadding one, with one floor on the board');
// A tab behind another is hidden and Chrome slows its timers to one a
// second, so the page being driven is brought to the front at each turn.
await a.front();
await openSettings(a);
await a.evalJs(`document.querySelector('#ao-more').scrollIntoView({ block: 'center' })`);
await rowsAre(a, 8);
const giveA = await choosers(a);
await giveA.choose('#ao-zip', zipOnDisk('jira', filesOf(GIVE.jira)));
await setupOpen(a, 'jira');
const DOES = DOES_JIRA;
eq([await setupDoes(a), await has(a, '#as-f--floors'), await setupFoot(a)], [DOES, false, ['0.3.1', ['Cancel', false], ['Add', false]]], 'the setup of a zip: what it does, no floors to choose with one on the board, and Add not held');
await both(a, 'browser-setup-one-floor', null);
await pressed(a, '#as-add');
await setupGone(a);
await until(a, `!!document.querySelector('#ao-jira.open')`, 'the new row is there, open for what it needs');
let jira = await rowOf('jira');
eq([jira?.on, jira?.floors, jira?.all_floors], [true, ['site-rebuild'], false], 'added, on, and on the board\'s one floor');
ok(await a.evalJs(`document.querySelector('#ao-sw-jira').checked`), 'its switch is on');
await until(a, `document.activeElement?.id === 'ao-in-jira-site'`, 'the setting it needs has the focus');
await lineIs(a, 'jira', 'Needs its Site');
ok(await a.evalJs(`document.querySelector('#ao-ln-jira').classList.contains('warn')`), 'the row says "Needs its Site", in caution');
eq(await text(a, '#set-addons .bld-total'), '1', 'and the heading has its total');
ok(await a.evalJs(`!!document.querySelector('#ao-jira .ao-ic img[src^="data:image/svg+xml"]')`), 'the row\'s icon is an <img> on its tile');

/* ---------- its settings ---------- */

console.log('\nan open card: its settings');
eq(await bodyParts(a, 'jira'), ['What it does', 'Site', 'API token', 'Limit', 'Mode', 'Verbose', 'end'], 'what it does at the left, its settings in the manifest\'s order at the right, then the last line; no Floors with one floor');
eq(await J(a, `['site', 'token', 'limit'].map((k) => document.querySelector('#ao-in-jira-' + k).getAttribute('placeholder'))`), [null, null, 'Optional'],
  'an empty field of a setting that is not required reads "Optional" (Limit); one that is required says nothing (Site, API token)');
eq(await J(a, `(() => { const i = document.querySelector('#ao-in-jira-limit'); const ph = getComputedStyle(i, '::placeholder'); const p = document.createElement('span'); p.style.color = 'var(--needs-muted)'; i.parentElement.append(p); const want = getComputedStyle(p).color; p.remove(); return [ph.color === want, ph.opacity, ph.fontSize === getComputedStyle(i).fontSize, [...document.querySelectorAll('#ao-body-jira select, #ao-body-jira input[type="checkbox"]')].some((e) => e.hasAttribute('placeholder'))]; })()`), [true, '1', true, false],
  'in --needs-muted at full strength and at the field\'s own size; a choice and a box are as they were');
await a.evalJs(`document.querySelector('#ao-jira').scrollIntoView({ block: 'center' })`);
await both(a, 'jira-open-nothing-filled-in', '#ao-jira');
await a.type('northwind.atlassian.net');
await a.key('Tab');
await waitFor(async () => (await rowOf('jira')).settings.find((s) => s.key === 'site').value === 'northwind.atlassian.net', 'a text setting is saved on leaving its field');
ok(true, 'a text setting is saved on leaving its field');
await lineIs(a, 'jira', 'Needs its API token');
eq(await J(a, `[document.querySelector('#ao-in-jira-site').value, document.querySelector('#ao-in-jira-token').value, !!document.querySelector('#ao-saved-jira-token')]`), ['northwind.atlassian.net', '', false],
  'once the board has answered that save, the line is the next thing its computer is missing: "Needs its API token", over a filled Site and an empty API token');
eq(await J(a, `(() => { const m = document.querySelector('#ao-in-jira-mode'); return [[...m.options].map((o) => [o.value, o.textContent]), m.selectedOptions[0].textContent]; })()`), [[['', 'Not set'], ['fast', 'fast'], ['thorough', 'thorough']], 'Not set'],
  'a choice not made reads "Not set", never a blank line');
ok(await a.evalJs(`document.querySelector('label[for="ao-in-jira-token"]').title === 'A token from your Atlassian account' && document.querySelector('#ao-in-jira-token').type === 'password'`), 'a secret not set is a password field, and the add-on\'s help is the field\'s title');
eq(await J(a, `(() => { const l = document.querySelector('#ao-help-jira-token'); return [l.textContent, l.getAttribute('href'), l.target, l.closest('.ao-f').querySelector('.ao-c').contains(l)]; })()`),
  ['Get a token', 'https://id.atlassian.com/manage-profile/security/api-tokens', '_blank', false], 'its link for getting a key is one link under the field, in the author\'s words');
await both(a, 'section-one-open', '#set-addons');
await both(a, 'state-needs-setting', '#ao-jira');

console.log('\na save that is not taken: one line under the field');
const typeToken = async (value) => { await a.press('#ao-in-jira-token'); await a.evalJs(`document.querySelector('#ao-in-jira-token').value = ''; 'ok'`); await a.type(value); };
// Its computer's key store will not keep the key: the board answers with the row, and the key is still not set.
studio.refuse.secret = true;
await typeToken(TOKEN);
await pressed(a, '#ao-save-jira-token');
await noteIs(a, 'jira', 'token', 'Not saved. Try again.');
eq(await J(a, `(() => { const n = document.querySelector('#ao-note-jira-token'); return [document.querySelector('#ao-in-jira-token').value, !!document.querySelector('#ao-saved-jira-token'), n.previousElementSibling.className, n.closest('.ao-f').id, n.nextElementSibling?.id ?? null]; })()`),
  ['', false, 'ao-c', 'ao-f-jira-token', 'ao-help-jira-token'], 'a key its computer would not keep: the field is empty again and one line under it says "Not saved. Try again.", above the link');
ok(await inText(a, '#ao-note-jira-token'), 'in the text\'s own ink: it is the only sign the key was not kept');
eq([studio.fetched.length, await holds(a, TOKEN), (await rowOf('jira')).settings.find((x) => x.key === 'token').set], [1, CLEAN, false], 'the value went to that computer and is nowhere on the page, and the board says the key is not set');
await both(a, 'save-failed-secret', '#ao-jira');
await a.press('#ao-in-jira-token');
await until(a, `!document.querySelector('#ao-note-jira-token')`, 'the line goes at the next press');
ok(true, 'the line is gone at the next press');
studio.refuse.secret = false;
await a.evalJs(`document.querySelector('#ao-in-jira-token').value = 'k'.repeat(600); 'ok'`);
await pressed(a, '#ao-save-jira-token');
await noteIs(a, 'jira', 'token', 'Not saved. 500 characters at most.');
eq([await a.evalJs(`document.querySelector('#ao-in-jira-token').value`), studio.fetched.length], ['', 1], 'a key past 500 characters, which the board refuses: "Not saved. 500 characters at most."');
// The board's answers a check cannot bring about in time, given to the page in the contract's shape.
const GIVEN = [
  [504, refusedAs('addon_host_silent'), "Studio Mac didn't answer. Try again."],
  [409, refusedAs('no_host', { computer: 'Studio Mac' }), "Not saved. Studio Mac isn't connected."],
  [409, refusedAs('host_old', { computer: 'Studio Mac' }), 'Not saved. Studio Mac needs an update.'],
  [409, refusedAs('addon_host_cannot'), "Not saved. Studio Mac can't run add-ons."],
  [500, {}, 'Not saved. Try again.'],
];
const said = [];
for (const [status, body] of GIVEN) {
  await answerNext(a, '/api\\/addons\\/set/', status, body);
  await typeToken(TOKEN);
  await until(a, `!document.querySelector('#ao-note-jira-token')`, 'the line before is gone at the press');
  await pressed(a, '#ao-save-jira-token');
  await until(a, `!!document.querySelector('#ao-note-jira-token') && !document.querySelector('#ao-save-jira-token').disabled`, 'the save is answered and a line is drawn');
  said.push([await note(a, 'jira', 'token'), await a.evalJs(`document.querySelector('#ao-in-jira-token').value`)]);
}
eq(said, GIVEN.map(([, , want]) => [want, '']), 'each answer of the board\'s has its own line, with the computer\'s name, and the field empty (the answers given by the check: a computer that says nothing, one not connected, one too old, one that runs no add-ons, anything else)');
eq([await holds(a, TOKEN), studio.fetched.length], [CLEAN, 1], 'and through all of them the value is nowhere on the page');
await a.press('#ao-in-jira-token');
// The secret. The host is slow to take it, so the page is read while the Save is still out.
studio.delay.secret = 1500;
await a.press('#ao-in-jira-token');
await a.type(TOKEN);
eq(await a.evalJs(`document.querySelector('#ao-in-jira-token').value`), TOKEN, 'a token is typed into the field');
await pressed(a, '#ao-save-jira-token');
await sleep(400);
eq(await holds(a, TOKEN), CLEAN, 'from the press on Save the value is nowhere on the page: no field, no markup, no storage (read while the Save is still out)');
await until(a, `document.querySelector('#ao-saved-jira-token')?.textContent === 'Saved'`, 'the field reads "Saved"');
eq(await J(a, `[document.querySelector('#ao-saved-jira-token').textContent, document.querySelector('#ao-rep-jira-token').textContent, !!document.querySelector('#ao-in-jira-token')]`), ['Saved', 'Replace', false], 'saved, it is "Saved" and Replace, with no field');
eq(studio.fetched.slice(1).map((x) => x.values), [{ token: TOKEN }], 'the host fetched the value once, from the board');
ok(await a.evalJs(`document.querySelector('label[for="ao-in-jira-token"]').getBoundingClientRect().bottom <= document.querySelector('#ao-saved-jira-token').getBoundingClientRect().top`), 'the label stands over its control');
eq(await holds(a, TOKEN), CLEAN, 'and the value is still nowhere on the page, nor in any answer the page was given');
studio.delay.secret = 0;
await lineIs(a, 'jira', 'site-rebuild');
ok(!(await a.evalJs(`document.querySelector('#ao-ln-jira').className.includes('warn')`)), 'working, the row\'s line is its floor, muted');
await pressed(a, '#ao-rep-jira-token');
await until(a, `document.activeElement?.id === 'ao-in-jira-token'`, 'Replace brings back the empty field, focused');
eq(await J(a, `[document.querySelector('#ao-in-jira-token').value, !!document.querySelector('#ao-ok-jira-token'), !!document.querySelector('#ao-no-jira-token'), !!document.querySelector('#ao-saved-jira-token')]`), ['', true, true, false], 'empty, with ✓ and ✕ as in Buildings');
await a.type('half-typed');
await a.key('Escape');
await until(a, `!!document.querySelector('#ao-saved-jira-token')`, 'Escape puts "Saved" back');
ok(await a.evalJs(`document.getElementById('settings-dlg').open`), 'and Escape was kept from the dialog: Settings is still open');
await pressed(a, '#ao-rep-jira-token');
await until(a, `document.activeElement?.id === 'ao-in-jira-token'`, 'Replace again');
await a.type(TOKEN2);
await a.key('Enter', { text: '\r' });
await waitFor(() => studio.fetched.length === 3, 'Return saves the replacement');
await until(a, `!!document.querySelector('#ao-saved-jira-token')`, 'and it reads "Saved" again');
eq([studio.fetched[2].values, await holds(a, TOKEN2)], [{ token: TOKEN2 }, CLEAN], 'Return saved it, and the second value is nowhere on the page either');
// A replacement its computer's key store will not keep. The earlier value is
// still kept, so the board's row still says the key is set: `unsaved` is the only sign.
studio.refuse.secret = true;
await pressed(a, '#ao-rep-jira-token');
await until(a, `document.activeElement?.id === 'ao-in-jira-token'`, 'Replace once more');
await a.type(TOKEN3);
await pressed(a, '#ao-ok-jira-token');
await noteIs(a, 'jira', 'token', 'Not saved. Try again.');
eq([await J(a, `[document.querySelector('#ao-in-jira-token')?.value ?? null, !!document.querySelector('#ao-ok-jira-token'), !!document.querySelector('#ao-saved-jira-token'), window.__answers.some((t) => /api\\/addons\\/set/.test(t) && t.includes('"unsaved":["token"]'))]`), (await rowOf('jira')).settings.find((x) => x.key === 'token').set, await holds(a, TOKEN3)], [['', true, false, true], true, CLEAN],
  'a replaced key its computer would not keep: the board still says the key is set and names it in `unsaved`, and the page does not read "Saved": the field stays, empty, with "Not saved. Try again." under it');
ok(await inText(a, '#ao-note-jira-token'), 'in the text\'s own ink');
await both(a, 'replace-not-kept', '#ao-jira');
studio.refuse.secret = false;
await pressed(a, '#ao-no-jira-token');
await until(a, `!!document.querySelector('#ao-saved-jira-token') && !document.querySelector('#ao-note-jira-token')`, '✕ puts "Saved" back, and the line is gone');
// A number, a choice, yes or no.
await a.press('#ao-in-jira-limit');
await a.evalJs(`document.querySelector('#ao-in-jira-limit').select()`);
await a.type('25');
await a.key('Tab');
await a.evalJs(`(() => { const s = document.querySelector('#ao-in-jira-mode'); s.value = 'thorough'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
await a.press('#ao-in-jira-verbose');
await waitFor(async () => { const s = (await rowOf('jira')).settings; return s.find((x) => x.key === 'limit').value === 25 && s.find((x) => x.key === 'mode').value === 'thorough' && s.find((x) => x.key === 'verbose').value === true; }, 'a number, a choice and a yes are saved as a number, one of its options and true');
ok(true, 'a number, a choice and a yes or no are saved as they are set (25, "thorough", true)');
// A plain field keeps what was typed; a choice, the switch and a floor go back.
await a.press('#ao-in-jira-limit');
await a.evalJs(`document.querySelector('#ao-in-jira-limit').select()`);
await a.type('1e30');
await a.key('Tab');
await noteIs(a, 'jira', 'limit', "Not saved. That value can't be used.");
eq([await a.evalJs(`document.querySelector('#ao-in-jira-limit').value`), (await rowOf('jira')).settings.find((x) => x.key === 'limit').value], ['1e30', 25],
  'a number the board refuses: "Not saved. That value can\'t be used." under the field, which keeps what was typed while the board keeps what it had');
await a.press('#ao-in-jira-limit');
await a.evalJs(`document.querySelector('#ao-in-jira-limit').select()`);
await a.type('30');
await a.key('Tab');
await waitFor(async () => (await rowOf('jira')).settings.find((x) => x.key === 'limit').value === 30, 'typed again, it is saved');
ok(!(await has(a, '#ao-note-jira-limit')) && await a.evalJs(`document.querySelector('#ao-in-jira-limit').value`) === '30', 'typed again and taken, the line is gone');
await answerNext(a, '/api\\/addons\\/set/', 500, {});
await a.evalJs(`(() => { const s = document.querySelector('#ao-in-jira-mode'); s.value = 'fast'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
await noteIs(a, 'jira', 'mode', 'Not saved. Try again.');
eq([await a.evalJs(`document.querySelector('#ao-in-jira-mode').value`), (await rowOf('jira')).settings.find((x) => x.key === 'mode').value], ['thorough', 'thorough'], 'a choice that is not taken goes back to what it was, with the line under it (the answer given by the check)');
await answerNext(a, '/api\\/addons\\/set/', 500, {});
await a.press('#ao-sw-jira');
await noteIs(a, 'jira', null, 'Not saved. Try again.');
eq([await a.evalJs(`document.querySelector('#ao-sw-jira').checked`), (await rowOf('jira')).on, await a.evalJs(`document.querySelector('#ao-note-jira').parentElement.matches('#ao-jira > .ac-top')`), await has(a, '#ao-note-jira-mode'), await inText(a, '#ao-note-jira')], [true, true, true, false, true],
  'the switch not taken goes back, with the same line in the card\'s upper part, in the text\'s ink; and that press put the line before it away');
await pressed(a, '#ao-press-jira');
await until(a, `!document.querySelector('#ao-body-jira')`, 'the row is closed');
await answerNext(a, '/api\\/addons\\/set/', 409, refusedAs('no_host', { computer: 'Studio Mac' }));
await a.press('#ao-sw-jira');
await noteIs(a, 'jira', null, "Not saved. Studio Mac isn't connected.");
eq([await line(a, 'jira'), await a.evalJs(`document.querySelectorAll('#ao-jira .ac-say').length`), await a.evalJs(`document.querySelector('#ao-sw-jira').checked`)], ['site-rebuild', 1, true], 'on a closed card it is in the same place, the foot\'s own line stays, and the switch is back');
await both(a, 'switch-not-taken', '#ao-jira');
await pressed(a, '#ao-press-jira');
await until(a, `!document.querySelector('#ao-note-jira')`, 'gone at the next press');
ok(true, 'and it is gone at the next press');
eq(await J(a, `[...document.querySelectorAll('#ao-body-jira .ao-does li')].map((l) => l.textContent)`), DOES, 'the open row says what it does, the same lines');
eq(await J(a, `[document.querySelector('#ao-jira .ac-by').textContent, document.querySelector('#ao-jira-by')?.getAttribute('href'), [...document.querySelector('#ao-ft-jira').children].filter((e) => e.textContent).map((e) => e.textContent), document.querySelector('#ao-rm-jira').className]`),
  ['by Dana Reyes', 'https://example.com/dana', ['0.3.1', 'Add again…', 'Remove'], 'btn dg'], 'under its name "by Dana Reyes", with the author\'s link; and its last line: the version, "Add again…" since it came from a zip, and Remove in the quiet danger colours');

await pressed(a, '#ao-fold');
ok(await a.evalJs(`document.querySelector('#set-ao-body').hidden && document.querySelector('#set-addons').classList.contains('folded') && document.querySelector('#ao-fold').title === 'Show the add-ons'`), 'with one added the section folds, as Buildings does');
await pressed(a, '#ao-fold');
ok(await seen(a, '#ao-jira') && await a.evalJs(`document.querySelector('#ao-fold').title`) === 'Hide the add-ons', 'and unfolds');

/* ---------- the header with one view, and its window ---------- */

console.log('\nthe header with one view');
await a.front();
await closeSettings(a);
await until(a, `!!document.querySelector('#hdr-group [data-addon="jira"]')`, 'the header gains the add-ons icon');
const JIRA_B64 = Buffer.from(JIRA_ICON).toString('base64');
const polled = (await api('/api/floor')).body;
eq([polled.addons, JSON.stringify(polled).includes(JIRA_B64), await a.evalJs(`window.__answers.some((t) => /api\\/(floor|state)/.test(t) && t.includes(${JSON.stringify(JIRA_B64)}))`)], [[{ id: 'jira', name: 'Jira' }], false, false],
  '/api/floor lists the view by id and name and carries no icon: none is in any answer this page polls');
eq(await J(a, `(() => { const b = document.querySelector('#hdr-group').firstElementChild; return [b.dataset.addon, b.title, b.hasAttribute('data-hpop'), b.querySelector('use').getAttribute('href'), !!document.querySelector('#hdr-addons path')]; })()`),
  ['jira', 'Jira', false, '#hdr-addons', true], 'first in the row, the board\'s own glyph, titled with the add-on\'s name, and no popout');
ok(!(await a.evalJs(`document.getElementById('hdr-div').hidden`)), 'and the divider is drawn');
await both(a, 'header-one', 'header.topbar');
const pagesBefore = (await targets({ port: CDP })).length;
await a.press('#hdr-group [data-addon="jira"]');
const w = await attach((u) => /\/addon\?id=jira$/.test(u), { port: CDP });
ok(true, 'one press opens its window at once: /addon?id=jira');
ok(!(await a.evalJs(`!document.getElementById('hdr-pop').hidden`)), 'with no popout in between');
// Read as soon as there is a frame, shown or not: a frame given any other way is one the page's own policy may never load.
await until(w, `!!document.querySelector('#vw-frame')`, 'the window has a frame');
eq(await J(w, `(() => { const fr = document.querySelector('#vw-frame'); return [fr.getAttribute('sandbox'), fr.hasAttribute('srcdoc'), fr.hasAttribute('src'), fr.hasAttribute('allow')]; })()`), ['allow-scripts', true, false, false],
  'the frame is sandbox="allow-scripts" and nothing more, given by srcdoc and not by src');
await until(w, `!!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'the view is loaded and shown');
await w.scheme('light');
// Headless Chrome opens every window at 800 × 600 whatever is asked, so the
// size is read as what the page asked for, and the window as one of its own
// (and then given that size, for the pictures).
eq([await J(a, `window.__opened.at(-1).slice(0, 2)`), /^popup=yes,width=\d+,height=\d+,left=-?\d+,top=-?\d+$/.test(await a.evalJs(`window.__opened.at(-1)[2]`)), await J(w, `[window.name, window.opener !== null]`)], [['./addon?id=jira', 'orch-addon-jira'], true, ['orch-addon-jira', true]],
  'asked for as a window of its own, named for the add-on, with a size and a place (which place: the part `place`)');
await w.resize(900, 700);

console.log('\nthe window\'s page: its header on every answer');
const CSP = "frame-src 'self'";
const first = await fetch(`${base}/addon?id=jira`);
const etag = first.headers.get('etag');
await first.text();
eq([first.status, first.headers.get('content-security-policy'), first.headers.get('cache-control')], [200, CSP, 'no-store'], 'GET /addon: 200 with Content-Security-Policy: frame-src \'self\', and no-store');
// By node:http, so the request goes out as written (a 304 has to be seen, not a fresh copy).
const cond = await new Promise((res, rej) => { http.get(`${base}/addon?id=jira`, { headers: { 'if-none-match': etag ?? '' } }, (r) => { r.resume(); res({ status: r.statusCode, csp: r.headers['content-security-policy'] ?? null }); }).on('error', rej); });
eq([cond.status, cond.csp], [304, CSP], 'a conditional GET is answered 304, and the 304 carries the header too');
const head = await fetch(`${base}/addon?id=jira`, { method: 'HEAD' });
eq([head.status, head.headers.get('content-security-policy')], [200, CSP], 'and a HEAD');
const spellings = [];
for (const p of ['/addon.html', '/ADDON.HTML', '/%61ddon.html', '/addon.html?id=jira', '/x/../addon.html']) { const r = await fetch(`${base}${p}`); const t = await r.text(); spellings.push([p, r.status, /vw-bar/.test(t), r.headers.get('content-security-policy')]); }
ok(spellings.every(([, s, page]) => s === 404 && !page), 'the file is served at no other spelling of its address (each 404, none the page)', JSON.stringify(spellings));
// The init read below is the reloaded window's, in the light theme this check gave it: the first one was the system's.
const initsBefore = studio.reported('init').length;
await w.goto(`${base}/addon?id=jira`);
await until(w, `!!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'the window, reloaded, shows the view again');
ok(true, 'reloaded, the window loads the view again (its header is read below, from inside the frame)');

console.log('\nthe window: the bar, the title, the frame');
await w.front();
eq(await J(w, `(() => { const b = document.querySelector('#vw-bar').getBoundingClientRect(); const fr = document.querySelector('#vw-frame').getBoundingClientRect(); return [b.top, b.height, Math.round(fr.top), Math.round(fr.left), Math.round(fr.width), Math.round(fr.bottom) === window.innerHeight]; })()`),
  [0, 40, 40, 0, await w.evalJs(`window.innerWidth`), true], 'a 40 px bar the board draws, and the frame fills the rest, edge to edge');
eq(await J(w, `[document.querySelector('#vw-bar b').textContent, !!document.querySelector('#vw-bar .ao-ic img'), !!document.querySelector('#vw-floor'), document.title]`), ['Jira', true, false, 'Jira · site-rebuild'],
  'the bar: its icon and name; added to one floor there is no picker, and the title is "Jira · site-rebuild"');
ok(await w.evalJs(`document.querySelector('#vw-frame').srcdoc.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \\'none\\'')`), 'and what it is given starts with the board\'s own policy for a view');
const CALM = { version: 0, nudges: 0, asking: false, board: { nudges: 0, asking: false } };
eq([await J(w, `window.orchAttention.get()`), JSON.parse(await w.evalJs(`window.orchAttention.next(-1).then(JSON.stringify)`))], [CALM, CALM],
  'it gives the desktop app the report a board window gives: a calm one');

console.log('\nthe message API: init');
const init = (await waitFor(() => studio.reported('init').length > initsBefore && studio.reported('init').at(-1), 'the view reports the init it was given'));
eq(Object.keys(init.init).sort(), ['addon', 'agent', 'api', 'can', 'colors', 'floor', 'floors', 'fonts', 'orch', 'theme', 'type'], 'init carries every name the contract freezes');
eq([init.init.api, init.init.addon, init.init.theme, init.init.floor, init.init.floors, init.init.agent], [1, { id: 'jira', name: 'Jira', version: '0.3.1' }, 'light', 'site-rebuild', [{ id: 'site-rebuild', name: 'site-rebuild' }], null],
  'api 1, the add-on, the theme, its floor, the floors it was added to, agent null');
eq(Object.keys(init.init.colors), ['bg', 'surface', 'surface_2', 'border', 'text', 'muted', 'accent', 'good', 'caution', 'bad'], 'the ten colours under the contract\'s names');
ok(Object.values(init.init.colors).every((c) => /^(rgb|color)\(/.test(c)) && new Set(Object.values(init.init.colors)).size >= 8, 'each a colour the browser resolved', JSON.stringify(init.init.colors));
const pageColors = await J(w, `(() => { const cs = getComputedStyle(document.body); return [cs.backgroundColor, cs.color]; })()`);
eq([init.init.colors.bg, init.init.colors.text], pageColors, 'bg and text are the page\'s own computed colours');
ok(/\S/.test(init.init.fonts.ui) && /mono/i.test(init.init.fonts.mono) && Object.keys(init.init.fonts).length === 2, 'and both font stacks', JSON.stringify(init.init.fonts));
eq([init.fromParent, init.origin], [true, 'null'], 'the view heard it from its parent, and its own origin is null');
await both(w, 'window-loaded');

console.log('\nthe message API: theme');
// The page has to have seen light before it can see a change to dark: two switches inside one frame are one to it.
await until(w, `!matchMedia('(prefers-color-scheme: dark)').matches`, 'the window is in the light theme');
await sleep(300);
let mark = studio.reports.length;
await w.scheme('dark');
const themed = await waitFor(() => studio.reported('theme', mark).find((t) => t.theme === 'dark'), 'the view is told the theme changed');
ok(themed.theme === 'dark' && Object.keys(themed.colors).length === 10 && themed.colors.bg !== init.init.colors.bg, '`theme` on a change: dark, with the ten colours as they now are', JSON.stringify(themed).slice(0, 200));
await w.scheme('light');
await waitFor(() => studio.reported('theme', mark).at(-1)?.theme === 'light', 'and light again');

console.log('\nthe message API: call');
mark = studio.reports.length;
studio.order({ do: 'echo', q: 'open bugs' });
const echo = await waitFor(() => studio.reported('echo', mark).at(-1), 'the view reports its call\'s result');
eq(echo, { orch: 1, type: 'result', id: echo.id, ok: true, content: [{ type: 'text', text: 'found for open bugs' }], structured: { n: 2, q: 'open bugs' } }, 'a call goes round: the page posts it, the host runs it, the view gets `result` with its id, content and structured');
eq(studio.ops('call').filter((p) => p.tool === 'search_issues').at(-1), { req: studio.ops('call').filter((p) => p.tool === 'search_issues').at(-1).req, op: 'call', id: 'jira', tool: 'search_issues', arguments: { q: 'open bugs' } }, 'the host was handed this add-on\'s id, the tool and its arguments');
mark = studio.reports.length;
studio.holds.length = 0;
studio.order({ do: 'five' });
await waitFor(() => studio.holds.length === 4, 'four calls reach the host');
await sleep(1500);
eq(studio.holds.length, 4, 'of five sent at once, four are out and the fifth is held by the page (1.5 s)');
studio.holds[0].go();
await waitFor(() => studio.holds.length === 5, 'the fifth goes when one comes back');
ok(true, 'the fifth goes when one comes back');
for (const h of studio.holds.slice(1)) h.go();
const five = await waitFor(() => studio.reported('five', mark).at(-1), 'the view reports all five');
eq(five.map((r) => [r.ok, r.structured?.held]), [[true, 1], [true, 2], [true, 3], [true, 4], [true, 5]], 'and each of the five is answered with its own result');

console.log('\nthe message API: what is not done on a view\'s word');
mark = studio.reports.length;
const callsBefore = studio.calls.length;
studio.order({ do: 'unknown', url: OTHER });
await waitFor(() => studio.reported('unknown-sent', mark).length, 'the view has sent its unknown messages');
await sleep(600);
ok(!(await has(w, '#vw-ask')) && (await targets({ port: CDP })).length === pagesBefore + 1, 'an unknown type, another envelope, a bare string, a call with no id: each ignored');
// Another window speaks: this page itself, while a press is fresh, so only the source test stands between it and the bar.
await w.press('#vw-bar');
await w.evalJs(`window.postMessage({ orch: 1, type: 'open', url: ${JSON.stringify(OTHER)} }, '*'); window.postMessage({ orch: 1, type: 'call', id: 'x1', tool: 'search_issues', arguments: { q: 'not the frame' } }, '*'); 'sent'`);
await sleep(900);
ok(!(await has(w, '#vw-ask')) && !studio.calls.slice(callsBefore).some((c) => c.arguments?.q === 'not the frame'), 'a message from a window that is not the frame is ignored: no question in the bar, no call made');

console.log('\nthe message API: open');
await sleep(5500); // every press so far is spent
// Every address a new tab has been seen at: none of these can load (the
// second origin speaks no TLS), and a tab that fails goes on to an error
// page of Chrome's own, so what is counted is what was ever seen.
const everOpened = new Set();
const tabs = async () => { for (const u of await targets({ port: CDP })) if (/^https?:\/\/[a-z.]*\.localhost:/.test(u) && !u.startsWith(base) && !(GUEST_BASE && u.startsWith(GUEST_BASE))) everOpened.add(u); return [...everOpened]; };
eq(await w.evalJs(`navigator.userActivation.isActive`), false, 'no press is fresh in the window');
mark = studio.reports.length;
studio.order({ do: 'open', url: NAMED });
await waitFor(() => studio.reported('asked-open', mark).length === 1, 'the view asked for a named site with no press');
studio.order({ do: 'open', url: OTHER });
await waitFor(() => studio.reported('asked-open', mark).length === 2, 'and for another host with no press');
await sleep(800);
const errorTabs = async () => (await targets({ port: CDP })).filter((u) => /^chrome-error:/.test(u)).length;
eq([await tabs(), await errorTabs(), await has(w, '#vw-ask')], [[], 0, false], 'with no press nothing opens and nothing is asked, for a named site or any other');
await w.press(viewButton(0));
await waitFor(async () => (await tabs()).length === 1, 'a press in the view, then a named site');
eq(await tabs(), [NAMED], 'on a press, a link to a site the add-on names opens at once');
ok(!(await has(w, '#vw-ask')), 'with nothing asked');
await w.press(viewButton(3));
await waitFor(async () => (await tabs()).length === 2, 'a host under a named site');
ok((await tabs()).includes(UNDER), 'and so does a host under a named site', JSON.stringify(await tabs()));
await w.press(viewButton(2));
await sleep(700);
eq([(await tabs()).length, await has(w, '#vw-ask')], [2, false], 'http is not opened and not asked about');
await w.press(viewButton(1));
await until(w, `!!document.querySelector('#vw-ask')`, 'another host: the bar asks');
eq(await J(w, `[document.querySelector('#vw-ask').textContent, ...[...document.querySelectorAll('#vw-bar button')].map((b) => b.textContent)]`), ['Open other.localhost?', 'Cancel', 'Open'], 'for any other host the bar asks "Open other.localhost?" with Cancel and Open, naming the real host');
await sleep(500);
eq((await tabs()).length, 2, 'and nothing has opened');
eq([await baseOf(w, '#vw-ask'), await baseOf(w, '#vw-ask-yes')], [await baseOf(w, '#vw-ask-no'), await baseOf(w, '#vw-ask-no')], 'the question stands on the baseline of its buttons\' words');
await both(w, 'window-open-asks', '#vw-bar');
await w.press('#vw-ask-no');
await until(w, `!document.querySelector('#vw-ask')`, 'Cancel puts the question away');
await sleep(400);
eq((await tabs()).length, 2, 'Cancel opens nothing');
await w.press(viewButton(1));
await until(w, `!!document.querySelector('#vw-ask')`, 'asked again');
await w.press('#vw-ask-yes');
await waitFor(async () => (await tabs()).length === 3, 'Open opens it');
eq([(await tabs()).includes(OTHER), await has(w, '#vw-ask')], [true, false], 'Open opens that address, and the question is gone');

console.log('\nthe message API: a call that fails, and the cover it brings');
await w.press(viewButton(4));
await w.press(viewButton(4));
mark = studio.reports.length;
studio.order({ do: 'fail', fail: 'refused' });
const failed = await waitFor(() => studio.reported('fail', mark).at(-1), 'the view reports the failed call');
eq([failed.ok, failed.code, failed.message], [false, 'refused', 'The token was not accepted.'], 'a tool that fails on a refused key: `result` not ok, code "refused", the tool\'s own words');
studio.state.jira = { code: 'refused', field: 'token' };
await until(w, `document.querySelector('#vw-cover .lw-empty-title')?.textContent === "Jira's API token was refused."`, 'the page reads the state again and covers the view');
eq(await J(w, `(() => { const c = document.querySelector('#vw-cover'); const r = c.getBoundingClientRect(); const b = c.querySelector('button'); return [c.className, Math.round(r.top), Math.round(r.height) === window.innerHeight - 40, b.textContent, getComputedStyle(b).pointerEvents, getComputedStyle(c).position, document.querySelector('#vw-frame').classList.contains('under')]; })()`),
  ['lw-empty', 40, true, 'Open Settings', 'auto', 'absolute', true], 'the cover is an .lw-empty block held under the bar, its button takes a press, and the view is not seen under it');
await both(w, 'window-refused');
// The new tab drops `?settings=addons&addon=jira` from its address as it opens
// Settings, which can leave it with the address another board page has:
// those are marked first, so the new one can be told from them.
await a.evalJs(`history.replaceState(null, '', '#a'); 'ok'`);
await f.evalJs(`history.replaceState(null, '', '#f'); 'ok'`);
await noteOpens(w);
await w.press('#vw-act');
const sPage = await attach((u) => u.startsWith(`${base}/`) && !/#|\/addon\?id=|settings=1|hub\.js/.test(u), { port: CDP });
await until(sPage, `document.getElementById('settings-dlg')?.open === true && !!document.querySelector('#ao-jira')`, 'Open Settings opens the board with Settings at Add-ons', 15000);
eq(await J(w, `window.__opened`), [['./?settings=addons&addon=jira', '_blank']], 'Open Settings asks for one window, at ./?settings=addons&addon=jira: the address names the window\'s own add-on');
ok(await sPage.evalJs(`(() => { const r = document.querySelector('#set-addons').getBoundingClientRect(); return r.top >= 0 && r.top < window.innerHeight; })()`), 'Open Settings (a view cannot) opens Settings in a browser, with the Add-ons section in sight');
ok(!/settings=|addon=/.test(await sPage.evalJs(`location.search`)), 'and the address no longer says so: a reload is the board');
await until(sPage, `document.querySelector('#ao-jira')?.classList.contains('open') && document.activeElement?.id === 'ao-in-jira-token' && !!document.querySelector('#ao-ok-jira-token')`, 'its row is open, the refused field on Replace and focused');
ok(true, 'its row is open, and the field its state names (the refused API token, on Replace) has the focus');
await sPage.close();
await w.front();
await studio.says('jira', { code: 'needs_setting', field: 'token' });
await until(w, `document.querySelector('#vw-cover .lw-empty-title')?.textContent === 'Jira needs its API token.'`, 'needs_setting: "Jira needs its API token."');
eq(await text(w, '#vw-cover button'), 'Open Settings', '"Jira needs its API token." with Open Settings');
await both(w, 'window-needs-key');
await studio.says('jira', { code: 'secret_waiting', field: 'token' });
await until(w, `document.querySelector('#vw-cover .lw-empty-title')?.textContent === "Jira can't read its saved API token."`, 'secret_waiting: its line');
let checks = studio.ops('check').length;
eq(await text(w, '#vw-cover button'), 'Try again', '"Jira can\'t read its saved API token." with Try again');
await w.press('#vw-act');
await waitFor(() => studio.ops('check').length === checks + 1, 'Try again has the host check it');
ok(true, 'Try again has the host check it');
// The check's own answer is back before the next state is said: the stand-in
// computer answers a check with the state it had when asked, and one that
// reached the board after the report below left the old state standing
// (seen once in forty runs, at load 12: "missing: its line" never came).
await until(w, `(() => { const b = document.querySelector('#vw-act'); return !!b && !b.disabled; })()`, 'the press is answered');
await studio.says('jira', { code: 'missing' });
await until(w, `document.querySelector('#vw-cover .lw-empty-title')?.textContent === "Jira's files are missing."`, 'missing: its line');
eq(await text(w, '#vw-cover button'), 'Open Settings', '"Jira\'s files are missing." with Open Settings');
eq(await J(w, `document.querySelectorAll('iframe').length`), 0, 'and the view that was running is no longer in the page: what is added again may be another view');
await studio.says('jira', { code: 'ok' });
await until(w, `!document.querySelector('#vw-cover') && !!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'its files back, the view is made again and shown', 20000);
ok(true, 'its files back, the cover lifts and the view is made again');
await studio.says('jira', { code: 'not_answering', said: 'Error: connect ECONNREFUSED 127.0.0.1:443' });
// A calm window reads its row every 30 s.
await until(w, `document.querySelector('#vw-cover .lw-empty-title')?.textContent === "Jira isn't answering."`, 'the cover "Jira isn\'t answering."', 40000);
checks = studio.ops('check').length;
eq(await cover(w), ["Jira isn't answering.", 'Try again'], 'its check failed: "Jira isn\'t answering." with Try again (not Reload: the view did speak)');
await both(w, 'window-cover-not-answering');
// A Try again its computer does not answer (35 s on the board: the answer is given by the check).
await stubbable(w);
await answerNext(w, '/api\\/addons\\/check/', 504, refusedAs('addon_host_silent'));
await w.press('#vw-act');
await until(w, `document.querySelector('#vw-unheard')?.textContent === "Studio Mac didn't answer. Try again."`, 'the cover says the computer did not answer');
eq(await J(w, `(() => { const u = document.querySelector('#vw-unheard'); return [u.previousElementSibling.id, getComputedStyle(u).fontSize, document.querySelector('#vw-act').disabled, document.querySelector('#vw-cover .lw-empty-title').textContent]; })()`), ['vw-act', '12px', false, "Jira isn't answering."],
  'Try again with no answer, in a window\'s cover: "Studio Mac didn\'t answer. Try again." under the button, at 12 px, and the button is there to press again (the answer given by the check)');
ok(await inText(w, '#vw-unheard'), 'in the text\'s own ink');
await both(w, 'try-again-unanswered-cover');
await w.press('#vw-bar');
await until(w, `!document.querySelector('#vw-unheard')`, 'gone at the next press');
ok(true, 'and it goes at the next press in the window');
// A Try again that fails some other way than its computer not answering (designer, 19467): the same place, its own words.
await answerNext(w, '/api\\/addons\\/check/', 500, {});
await w.press('#vw-act');
await until(w, `document.querySelector('#vw-unheard')?.textContent === "That didn't work. Try again."`, 'the cover says the press did not work');
eq(await J(w, `(() => { const u = document.querySelector('#vw-unheard'); return [u.previousElementSibling.id, getComputedStyle(u).fontSize, document.querySelector('#vw-act').disabled, document.querySelector('#vw-cover .lw-empty-title').textContent]; })()`), ['vw-act', '12px', false, "Jira isn't answering."],
  'Try again that fails some other way, in a window\'s cover: "That didn\'t work. Try again." in the unanswered line\'s place, under the button, which is there to press again (the answer given by the check: a 500)');
ok(await inText(w, '#vw-unheard'), 'in the text\'s own ink');
await both(w, 'try-again-failed-cover');
await w.press('#vw-bar');
await until(w, `!document.querySelector('#vw-unheard')`, 'gone at the next press');
await w.press('#vw-act');
await waitFor(() => studio.ops('check').length === checks + 1, 'that Try again runs the check');
ok(true, 'and that Try again runs the check');
// As above: the check's own answer is back before the next state is said.
await until(w, `(() => { const b = document.querySelector('#vw-act'); return !!b && !b.disabled; })()`, 'the press is answered');
await studio.says('jira', { code: 'needs_setting' });
await coverIs(w, 'Jira needs a setting.');
eq(await cover(w), ['Jira needs a setting.', 'Open Settings'], 'a needed setting it cannot name: "Jira needs a setting." with Open Settings');
await studio.says('jira', { code: 'refused' });
await coverIs(w, "Jira's settings were refused.");
eq(await cover(w), ["Jira's settings were refused.", 'Open Settings'], 'refused with no field named: "Jira\'s settings were refused." with Open Settings');

console.log('\na state that heals by itself: no cover, the bar says the row\'s line');
await studio.says('jira', { code: 'unreachable', host: 'northwind.atlassian.net' });
await barIs(w, "Can't reach northwind.atlassian.net");
eq(await J(w, `(() => { const l = document.querySelector('#vw-line'); const cs = getComputedStyle(l); const m = document.createElement('span'); m.style.color = 'var(--muted)'; document.body.append(m); const muted = getComputedStyle(m).color; m.remove();
  return [!!document.querySelector('#vw-cover'), document.querySelector('#vw-frame').classList.contains('under'), cs.fontSize, cs.color === muted, l.previousElementSibling.tagName, Math.round(window.innerWidth - l.getBoundingClientRect().right)]; })()`),
  [false, false, '12px', true, 'B', 14], 'the service away covers nothing: the view stays, and the bar says "Can\'t reach northwind.atlassian.net", muted, 12 px, at the right');
await both(w, 'window-bar-line');
await w.press(viewButton(1));
await until(w, `!!document.querySelector('#vw-ask')`, 'a link to another host is asked about');
eq(await J(w, `[!!document.querySelector('#vw-line'), document.querySelector('#vw-ask').textContent]`), [false, 'Open other.localhost?'], 'the link question takes the line\'s place while it stands');
await w.press('#vw-ask-no');
await barIs(w, "Can't reach northwind.atlassian.net");
ok(true, 'and the line is back once it is answered');
await studio.says('jira', { code: 'unreachable' });
await barIs(w, "Can't reach its service");
ok(!(await has(w, '#vw-cover')), 'with no host it can name: "Can\'t reach its service"');
await studio.says('jira', { code: 'checking' });
await until(w, `!document.querySelector('#vw-line')`, 'checking: at first the bar says nothing');
await barIs(w, 'Checking…');
ok(!(await has(w, '#vw-cover')) && await w.evalJs(`document.querySelector('#vw-frame')?.classList.contains('under') === false`), 'checking for more than a second: "Checking…" in the bar, and still no cover');
await studio.says('jira', { code: 'ok' });
// No cover was up (the row above), so what goes is the bar's line.
await until(w, `!document.querySelector('#vw-line') && !document.querySelector('#vw-cover') && document.querySelector('#vw-frame')?.classList.contains('under') === false`, 'put right, the bar\'s line goes by itself and the view is still shown');
ok(true, 'put right, the bar\'s line goes by itself and the view is still shown');

console.log('\na view that is not seen opens nothing, and one that is off is not run');
// The fixture view asks for its named site and for another, every 300 ms, with nobody pressing anything in it.
await w.evalJs(`window.__realOpen = window.open; window.__left = []; window.open = (...x) => { window.__left.push(x[0]); return null; }; 'ok'`);
mark = studio.reports.length;
studio.order({ do: 'open-every', urls: [NAMED, OTHER], ms: 300 });
await waitFor(() => studio.reported('opening-every', mark).length === 1, 'the view is asking on a timer', 20000);
for (const [state, said] of [[{ code: 'needs_setting', field: 'token' }, 'Jira needs its API token.'], [{ code: 'refused', field: 'token' }, "Jira's API token was refused."]]) {
  await studio.says('jira', state);
  await forward(w); // it has read "ok", so its own clock is 30 s now
  await coverIs(w, said);
  // A press in the window, on its bar: for some seconds the browser counts the page as pressed.
  await w.press('#vw-bar');
  await sleep(1500);
  eq([await J(w, 'window.__left'), await has(w, '#vw-ask'), await has(w, '#vw-frame')], [[], false, true],
    `under the cover "${said}" the view's frame is kept, and an \`open\` it sends is not acted on: no window, and no question in the bar, though the page has just been pressed`);
}
await studio.says('jira', { code: 'ok' });
await until(w, `!document.querySelector('#vw-cover') && !!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'the cover lifts');
await w.press('#vw-bar');
await sleep(1000);
eq([await J(w, 'window.__left'), await has(w, '#vw-ask')], [[], false], 'nor with the cover gone: a press on the board\'s own bar is none in the view');
await w.press({ x: 500, y: 450 });
await until(w, `window.__left.length > 0`, 'after a press in the view its messages are acted on', 15000);
await sleep(1000);
eq([await J(w, 'window.__left'), await has(w, '#vw-ask')], [[NAMED], false], 'after a press in the view the same messages are acted on, and one press is one link: its named site is opened once, and the other is not asked about');
mark = studio.reports.length;
studio.order({ do: 'open-stop' });
await waitFor(() => studio.reported('open-stopped', mark).length === 1, 'the view stops asking', 20000);
await sleep(400);
if (await has(w, '#vw-ask-no')) await w.press('#vw-ask-no');
await until(w, `!document.querySelector('#vw-ask')`, 'the question is put away');
await w.evalJs(`window.open = window.__realOpen; 'ok'`);
const instOn = studio.inst;
mark = studio.reports.length;
await api('/api/addons/set', { id: 'jira', on: false });
await until(w, `document.querySelector('#vw-cover .lw-empty-title')?.textContent === 'Jira is off.'`, 'off: its line', 40000);
eq(await text(w, '#vw-cover button'), 'Turn on', 'turned off while the window is open: "Jira is off." with Turn on');
eq(await J(w, `[document.querySelectorAll('iframe').length, !!document.querySelector('#vw-frame')]`), [0, false], 'and the view that was running is no longer in the page: an add-on that is off is not run to be hidden');
// Turn on that the board does not take (designer, 19467): said under the button (the answer given by the check).
await stubbable(w);
await answerNext(w, '/api\\/addons\\/set/', 409, refusedAs('no_host', { computer: 'Studio Mac' }));
await w.press('#vw-act');
await until(w, `document.querySelector('#vw-unheard')?.textContent === 'Not turned on. Try again.'`, 'the cover says it was not turned on');
eq([await J(w, `(() => { const u = document.querySelector('#vw-unheard'); const b = document.querySelector('#vw-act'); return [u.previousElementSibling.id, getComputedStyle(u).fontSize, b.textContent, b.disabled, document.querySelector('#vw-cover .lw-empty-title').textContent]; })()`), (await rowOf('jira')).on, await inText(w, '#vw-unheard')],
  [['vw-act', '12px', 'Turn on', false, 'Jira is off.'], false, true], '"Turn on" in a cover that the board does not take: "Not turned on. Try again." under the button, in the text\'s ink; it is still off, and the button is there to press again');
await both(w, 'turn-on-not-taken-cover');
await w.press('#vw-act');
await waitFor(async () => (await rowOf('jira')).on === true, 'Turn on turns it on');
await until(w, `!document.querySelector('#vw-unheard')`, 'and that press put the line away');
await until(w, `!document.querySelector('#vw-cover') && !!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'and the view is shown again', 20000);
ok(true, 'Turn on turns it on, and the view is shown again');
await waitFor(() => studio.reported('init', mark).length > 0 && studio.inst !== instOn, 'the view made again has been told init', 20000);
eq([await J(w, `document.querySelectorAll('iframe').length`), studio.reported('init', mark).length, studio.inst !== instOn], [1, 1, true], 'turned on, a new frame is made: the view says `ready` and is told `init` again, once, as a new instance of itself');

console.log('\na change in one window reaches the board\'s other windows at once');
await hearAddons(f);
await a.front();
await openSettings(a);
await until(a, `!!document.querySelector('#ao-sw-jira')`, 'the row is drawn');
// The window reads its state now, working and with no cover, so its own
// clock would not read again for 30 s (5 s while something is not right:
// a window that had read "checking" after Turn on was covered by its clock
// 3.6 s after the press, with nothing heard).
await waitFor(async () => (await rowOf('jira')).state.code === 'ok', 'Jira is working again');
await forward(w);
await sleep(1200);
await a.front();
// And this fixture's view is never quiet: it asks for its next order in a
// call its computer holds for 12 s, and a call that fails makes the window
// read. So a new one is begun here, and none ends in the seconds measured
// (without this a window that heard nothing was covered 3.6 and 4.6 s after
// the press, by the view's own call and not by its clock).
const nexts0 = studio.calls.filter((c) => c.tool === 'next').length;
for (const give of studio.nexts.splice(0)) give({ do: 'idle' });
await waitFor(() => studio.calls.filter((c) => c.tool === 'next').length > nexts0 && studio.nexts.length > 0, 'the view has begun a new wait for its order');
let t1 = Date.now();
await a.press('#ao-sw-jira');
await until(w, `document.querySelector('#vw-cover .lw-empty-title')?.textContent === 'Jira is off.'`, 'the window is covered', 8000);
let took1 = Date.now() - t1;
ok(took1 < 2500, `switched off in Settings, its open window says "Jira is off." at once (${(took1 / 1000).toFixed(1)} s; its own clock reads every 30 s)`);
eq(await J(f, `window.__heard`), [{ id: 'jira' }], 'what the other windows hear is the add-on\'s id and nothing else');
// And the other way: Settings has just read the list, so its clock is 10 s from the next read.
await waitFor(async () => (await a.evalJs(`Date.now() - ao.readAt`)) < 1500, 'Settings has just read the list', 15000);
const reads0 = await asked(a, '/GET \\.\\/api\\/addons$/');
t1 = Date.now();
await forward(w);
await w.press('#vw-act');
await until(a, `document.querySelector('#ao-sw-jira').checked && document.querySelector('#ao-jira').dataset.state !== 'off'`, 'Settings shows it on', 8000);
took1 = Date.now() - t1;
ok(took1 < 4000 && await asked(a, '/GET \\.\\/api\\/addons$/') > reads0, `turned on from its window's cover, the open Settings reads the list again and shows it on at once (${(took1 / 1000).toFixed(1)} s; its own clock reads every 10 s)`);
await until(w, `!document.querySelector('#vw-cover') && document.querySelector('#vw-frame')?.classList.contains('under') === false`, 'the view is shown again');
await closeSettings(a);
await w.front();

console.log('\ninside the frame: nothing reaches anything');
mark = studio.reports.length;
probe.log.length = 0;
// The frame under the covers was the same frame all along: the count it kept says so.
ok(true, 'the frame kept under a cover is the frame it was (read with the probes below)');
studio.order({ do: 'probe', board: base, probe: PROBE });
const pr = await waitFor(() => studio.reported('probe', mark).at(-1), 'the view reports what it could reach', 20000);
eq([pr.origin, pr.parentDoc, pr.cookie, pr.storage], ['null', 'SecurityError', 'SecurityError', 'SecurityError'], 'its origin is null: the page, the board\'s cookie and its storage each throw SecurityError');
ok(/^(null|undefined)$/.test(pr.opened), 'it cannot open a window', pr.opened);
eq([pr.fetchBoard, pr.fetchBoardRelative, pr.fetchProbe, pr.image, pr.socket === 'closed' ? 'error' : pr.socket], ['TypeError', 'TypeError', 'TypeError', 'error', 'error'],
  'fetch of the board\'s /api/floor (by address and relative), fetch of another origin, an image by address and a WebSocket each fail in the frame');
await sleep(800);
eq(probe.log, [], 'and the second origin\'s request log is empty: not a fetch, an image, a socket, a beacon or a form reached it');
studio.order({ do: 'leave', probe: PROBE });
await waitFor(() => studio.reported('leaving', mark).length, 'the view sets its own location to the second origin');
await sleep(1500);
eq(probe.log, [], 'the frame sending itself to another origin reaches nothing (the page\'s frame-src \'self\')');
await coverIs(w, "Jira isn't answering.");
eq([await cover(w), await has(w, '#vw-frame'), await J(w, `[location.pathname + location.search, document.querySelector('#vw-bar b').textContent]`)], [["Jira isn't answering.", 'Reload'], false, ['/addon?id=jira', 'Jira']],
  'a frame that loads a second time has gone somewhere by itself: it is taken away, the window says "Jira isn\'t answering." with Reload, and it is still the board\'s page with its bar');
let inits = studio.reported('init').length;
await w.press('#vw-act');
await waitFor(() => studio.reported('init').length > inits, 'Reload loads the view again');
await until(w, `!document.querySelector('#vw-cover') && !!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'and it is shown');
ok(true, 'Reload gives the window a new frame, and the view is shown again');
// The one address frame-src 'self' lets a frame go to is the board's own.
mark = studio.reports.length;
studio.order({ do: 'leave', to: `${base}/?from=the-view` });
await waitFor(() => studio.reported('leaving', mark).length, 'the view sets its own location to the board\'s address');
await coverIs(w, "Jira isn't answering.");
eq([await cover(w), await has(w, '#vw-frame'), await w.evalJs(`document.querySelectorAll('iframe').length`)], [["Jira isn't answering.", 'Reload'], false, 0],
  'a view that sets its own location to the board\'s own address: the frame is taken away with whatever it loaded, and the window says "Jira isn\'t answering." with Reload');
await both(w, 'window-view-navigated-itself');
inits = studio.reported('init').length;
await w.press('#vw-act');
await waitFor(() => studio.reported('init').length > inits, 'Reload loads the view again');
await until(w, `!document.querySelector('#vw-cover') && document.querySelector('#vw-frame')?.classList.contains('under') === false`, 'and it is shown');
ok(true, 'and Reload brings the add-on\'s own view back');

/* ---------- floors: several ---------- */

console.log('\nfloors, with several on the board');
await a.front();
await makeFloor('data-pipeline');
await makeFloor('mobile-app');
await makeFloor('docs-site');
await a.evalJs(`document.getElementById('refresh-now').click()`);
await openSettings(a);
await until(a, `!!document.querySelector('#ao-jira')`, 'the row is drawn');
if (!(await has(a, '#ao-body-jira'))) await pressed(a, '#ao-press-jira');
await until(a, `document.querySelectorAll('#ao-fl-jira input').length === 5`, 'the open row has Floors once the board has two or more', 15000);
eq(await J(a, `[...document.querySelectorAll('#ao-fl-jira label')].map((l) => [l.textContent.trim(), l.querySelector('input').checked, l.querySelector('input').disabled])`),
  [['All floors', false, false], ['data-pipeline', false, false], ['docs-site', false, false], ['mobile-app', false, false], ['site-rebuild', true, false]], 'Floors: "All floors" first, then each floor, ticked where it is on');
eq((await bodyParts(a, 'jira')).slice(0, 3), ['What it does', 'Floors', 'Site'], 'under what it does, at the left');
await pressed(a, '#ao-fl-jira input[data-floor="data-pipeline"]');
await lineIs(a, 'jira', '2 floors');
eq((await rowOf('jira')).floors.slice().sort(), ['data-pipeline', 'site-rebuild'], 'a floor ticked is on the board at once, and the line is "2 floors"');
await pressed(a, '#ao-fl-jira-all');
await lineIs(a, 'jira', 'All floors');
eq([(await rowOf('jira')).all_floors, await J(a, `[...document.querySelectorAll('#ao-fl-jira input[data-floor]')].map((i) => [i.checked, i.disabled])`)], [true, [[true, true], [true, true], [true, true], [true, true]]],
  '"All floors": the line says so, and every floor is ticked and held');
await pressed(a, '#ao-fl-jira-all');
await lineIs(a, 'jira', '4 floors');
await pressed(a, '#ao-fl-jira input[data-floor="docs-site"]');
await pressed(a, '#ao-fl-jira input[data-floor="mobile-app"]');
await lineIs(a, 'jira', '2 floors');
eq((await rowOf('jira')).floors.slice().sort(), ['data-pipeline', 'site-rebuild'], '"All floors" off leaves each floor ticked and the person\'s to untick');
await answerNext(a, '/api\\/addons\\/set/', 500, {});
await pressed(a, '#ao-fl-jira input[data-floor="docs-site"]');
await noteIs(a, 'jira', null, 'Not saved. Try again.');
eq([await a.evalJs(`document.querySelector('#ao-fl-jira input[data-floor="docs-site"]').checked`), (await rowOf('jira')).floors.slice().sort(), await line(a, 'jira')], [false, ['data-pipeline', 'site-rebuild'], '2 floors'],
  'a floor that is not taken goes back, with the card\'s one line (the answer given by the check)');
await a.press('#ao-h');
await until(a, `!document.querySelector('#ao-note-jira')`, 'gone at the next press');
if (!(await has(a, '#ao-body-jira'))) await pressed(a, '#ao-press-jira');
if (await a.evalJs(`document.querySelector('#set-addons').classList.contains('folded')`)) await pressed(a, '#ao-fold');

console.log('\na floor that is gone');
await makeFloor('zz-closing');
await a.evalJs(`document.getElementById('refresh-now').click()`);
await until(a, `document.querySelectorAll('#ao-fl-jira input').length === 6`, 'the new floor is in the row\'s Floors', 15000);
// Auto-refresh off, so this page's list of floors is the one it has, and then the floor is deleted on the board.
await pressed(a, '#autorefresh');
await until(a, `!document.querySelector('#autorefresh').checked`, 'Auto-refresh is off');
const gone = await api('/api/admin/channel/delete', { channel: 'zz-closing', confirm: 'zz-closing' });
if (gone.status !== 200) throw new Error(`the floor was not deleted: ${JSON.stringify(gone.body)}`);
await a.evalJs(`document.querySelector('#ao-fl-jira input[data-floor="zz-closing"]').scrollIntoView({ block: 'center' })`);
await pressed(a, '#ao-fl-jira input[data-floor="zz-closing"]');
await noteIs(a, 'jira', null, 'Not saved. That floor is gone.');
await until(a, `document.querySelectorAll('#ao-fl-jira input').length === 5`, 'the ticks are drawn again from the board\'s floors');
eq([await J(a, `[...document.querySelectorAll('#ao-fl-jira label')].map((l) => [l.textContent.trim(), l.querySelector('input').checked])`), (await rowOf('jira')).floors.slice().sort(), await note(a, 'jira'), await inText(a, '#ao-note-jira')],
  [[['All floors', false], ['data-pipeline', true], ['docs-site', false], ['mobile-app', false], ['site-rebuild', true]], ['data-pipeline', 'site-rebuild'], 'Not saved. That floor is gone.', true],
  'a floor ticked that the board no longer has: "Not saved. That floor is gone.", in the text\'s ink, and the ticks are drawn again from the board\'s floors, without it');
await pressed(a, '#autorefresh');
await until(a, `document.querySelector('#autorefresh').checked && !document.querySelector('#ao-note-jira')`, 'Auto-refresh is on again, and that press put the line away');
if (!(await has(a, '#ao-body-jira'))) await pressed(a, '#ao-press-jira');
await a.evalJs(`document.querySelector('#ao-jira').scrollIntoView({ block: 'center' })`);
await answerNext(a, '/api\\/addons\\/set/', 400, refusedAs('bad_request', { field: 'on' }));
await a.press('#ao-sw-jira');
await noteIs(a, 'jira', null, 'Not saved. Try again.');
eq([await a.evalJs(`document.querySelector('#ao-sw-jira').checked`), (await rowOf('jira')).on], [true, true], 'any other refusal of a switch or a floor is "Not saved. Try again.": "That value can\'t be used" is for a setting (the answer given by the check)');
await a.press('#ao-f-jira--does');
await until(a, `!document.querySelector('#ao-note-jira')`, 'gone at the next press');

console.log('\nthe window\'s floor picker');
await w.front();
await w.goto(`${base}/addon?id=jira`);
await until(w, `!!document.querySelector('#vw-floor') && document.querySelector('#vw-frame')?.classList.contains('under') === false`, 'reloaded, the bar has the floor picker');
eq(await J(w, `[[...document.querySelectorAll('#vw-floor option')].map((o) => o.textContent), document.querySelector('#vw-floor').value, document.title]`), [['data-pipeline', 'site-rebuild'], 'data-pipeline', 'Jira · data-pipeline'],
  'on two floors the bar has a picker of exactly those two, and the title names the one it is on');
mark = studio.reports.length;
await w.evalJs(`(() => { const s = document.querySelector('#vw-floor'); s.value = 'site-rebuild'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
const fl = await waitFor(() => studio.reported('floor', mark).at(-1), 'the view is told the floor');
eq([fl.floor, await w.evalJs(`document.title`)], ['site-rebuild', 'Jira · site-rebuild'], '`floor` on the picker, and the title follows it');
await both(w, 'window-picker', '#vw-bar');

/* ---------- every state's line ---------- */

console.log('\nthe states: each line, its tone and its action');
await a.front();
const shootState = async (name) => { await a.evalJs(`document.querySelector('#ao-jira').scrollIntoView({ block: 'center' })`); await both(a, `state-${name}`, '#ao-jira'); };
await shootState('ok');
// "Needs its API token" was read above, when the token really was empty.
await studio.says('jira', { code: 'needs_setting' });
await lineIs(a, 'jira', 'Needs a setting');
eq([await tone(a, 'jira'), await acts(a, 'jira')], ['warn', []], 'a needed setting it cannot name: "Needs a setting", caution, and no action');
await shootState('needs-a-setting');
await studio.says('jira', { code: 'secret_waiting', field: 'token' });
await lineIs(a, 'jira', "Can't read its saved API token");
eq([await tone(a, 'jira'), await acts(a, 'jira'), await a.evalJs(`document.querySelector('#ao-rep-jira-token').disabled`), await text(a, '#ao-saved-jira-token')], ['', ['Try again'], false, 'Saved'],
  'a saved secret that cannot be read: "Can\'t read its saved API token", muted, with Try again in its foot; the field still reads "Saved" and Replace can be pressed');
// One that will never read again (a login keychain reset, a profile moved to
// another PC) is replaced here: the person types it once more, as after a
// refusal (QA, desktop #41 F1). The line stays until its computer says otherwise.
{
  const fetched = studio.fetched.length;
  await pressed(a, '#ao-rep-jira-token');
  await until(a, `document.activeElement?.id === 'ao-in-jira-token'`, 'Replace brings the empty field while the saved one cannot be read');
  await a.type(TOKEN3);
  await a.key('Enter', { text: '\r' });
  await waitFor(() => studio.fetched.length === fetched + 1, 'a value typed over one that cannot be read reaches its computer');
  await until(a, `!!document.querySelector('#ao-saved-jira-token')`, 'and the field reads "Saved" again');
  eq([studio.fetched.at(-1).values, await holds(a, TOKEN3), await acts(a, 'jira')], [{ token: TOKEN3 }, CLEAN, ['Try again']], 'a saved secret that cannot be read is replaced: the new value goes to its computer once, is nowhere on the page, and Try again stays');
}
checks = studio.ops('check').length;
await pressed(a, '#ao-check-jira');
await waitFor(() => studio.ops('check').length === checks + 1, 'Try again asks the host to check');
ok(true, 'Try again asks the host to check');
await shootState('secret-waiting');
await studio.says('jira', { code: 'ok' });
await lineIs(a, 'jira', '2 floors');
// Read as the page reads it when Settings comes on screen (a calm list is
// read every 10 s, so an unasked change would be seen late and prove nothing
// about the first second).
await studio.says('jira', { code: 'checking' });
await closeSettings(a);
await openSettings(a);
await until(a, `document.querySelector('#ao-jira')?.dataset.state === 'checking'`, 'the page has read that it is checking');
eq(await line(a, 'jira'), '2 floors', 'checking: for its first second the row keeps the line it had');
await lineIs(a, 'jira', 'Checking…', 6000);
eq(await tone(a, 'jira'), '', 'then "Checking…", muted');
if (!(await has(a, '#ao-body-jira'))) await pressed(a, '#ao-press-jira');
await shootState('checking');
await studio.says('jira', { code: 'not_answering', said: 'Error: connect ECONNREFUSED 127.0.0.1:443' });
await lineIs(a, 'jira', "Isn't answering");
eq([await tone(a, 'jira'), await acts(a, 'jira'), await inText(a, '#ao-said-jira')], ['bad', ['Try again', 'It said: Error: connect ECONNREFUSED 127.0.0.1:443'], true],
  'the check failed: "Isn\'t answering" in --block, with Try again in the foot, and its last line, "It said: …", is the card\'s one line, in the text\'s ink');
await shootState('not-answering');
// A Try again its computer does not answer (35 s on the board: the answer is given by the check).
await answerNext(a, '/api\\/addons\\/check/', 504, refusedAs('addon_host_silent'));
await pressed(a, '#ao-check-jira');
await until(a, `document.querySelector('#ao-unheard-jira')?.textContent === "Studio Mac didn't answer. Try again."`, 'the row says the computer did not answer');
eq([await acts(a, 'jira'), await has(a, '#ao-said-jira'), await inText(a, '#ao-unheard-jira'), await a.evalJs(`document.querySelector('#ao-check-jira').disabled`), await line(a, 'jira')], [['Try again', "Studio Mac didn't answer. Try again."], false, true, false, "Isn't answering"],
  'Try again with no answer: "Studio Mac didn\'t answer. Try again." in the place of "It said: …" and in the text\'s ink (the answer given by the check)');
await shootState('try-again-unanswered');
await a.press('#ao-f-jira--does');
await until(a, `!document.querySelector('#ao-unheard-jira') && !!document.querySelector('#ao-said-jira')`, 'at the next press it goes, and "It said: …" is back');
ok(true, 'at the next press it goes, and "It said: …" is back');
// Failed some other way (designer, 19467): the same place, its own words.
await answerNext(a, '/api\\/addons\\/check/', 500, {});
await pressed(a, '#ao-check-jira');
await until(a, `document.querySelector('#ao-unheard-jira')?.textContent === "That didn't work. Try again."`, 'the row says the press did not work');
eq([await acts(a, 'jira'), await has(a, '#ao-said-jira'), await inText(a, '#ao-unheard-jira'), await a.evalJs(`document.querySelector('#ao-check-jira').disabled`), await line(a, 'jira')], [['Try again', "That didn't work. Try again."], false, true, false, "Isn't answering"],
  'Try again that fails some other way, on a card: "That didn\'t work. Try again." where the unanswered line goes, in the text\'s ink (the answer given by the check: a 500)');
await shootState('try-again-failed');
await a.press('#ao-f-jira--does');
await until(a, `!document.querySelector('#ao-unheard-jira') && !!document.querySelector('#ao-said-jira')`, 'at the next press it goes too');
await studio.says('jira', { code: 'refused', field: 'token' });
await lineIs(a, 'jira', 'API token was refused');
await until(a, `!!document.querySelector('#ao-ok-jira-token')`, 'the refused key\'s field goes to Replace in the open row');
eq([await tone(a, 'jira'), await a.evalJs(`document.querySelector('#ao-in-jira-token').value`), await has(a, '#ao-saved-jira-token'), await acts(a, 'jira')], ['warn', '', false, []],
  'the key refused: "API token was refused", caution; in a row that is open its field is on Replace, empty, and not "Saved"');
await shootState('refused');
await pressed(a, '#ao-no-jira-token');
await until(a, `!!document.querySelector('#ao-saved-jira-token')`, '✕ puts "Saved" back');
await pressed(a, '#ao-press-jira');
await until(a, `!document.querySelector('#ao-body-jira')`, 'the row is closed');
await pressed(a, '#ao-press-jira');
await until(a, `document.activeElement?.id === 'ao-in-jira-token' && !!document.querySelector('#ao-ok-jira-token')`, 'opened by the person, the refused field is on Replace and focused');
ok(true, 'opened by the person, the refused field is on Replace again and has the focus');
await closeSettings(a);
await openSettings(a);
await until(a, `document.querySelector('#ao-jira')?.classList.contains('open') && !!document.querySelector('#ao-ok-jira-token')`, 'opened from ⚙, the row opens by itself with the field on Replace');
await sleep(700);
eq(await J(a, `(() => { const d = document.getElementById('settings-dlg').getBoundingClientRect(); const top = document.querySelector('#set-auto').getBoundingClientRect(); return [document.querySelector('#set-addons').contains(document.activeElement), top.top >= d.top && top.bottom <= d.bottom]; })()`), [false, true],
  'opened from ⚙, the row in need opens by itself with that field on Replace, but nothing in Add-ons takes the focus and Settings stays at its top');
await pressed(a, '#ao-no-jira-token');
await studio.says('jira', { code: 'refused' });
await lineIs(a, 'jira', 'Its settings were refused');
eq([await tone(a, 'jira'), await acts(a, 'jira'), await text(a, '#ao-saved-jira-token')], ['warn', [], 'Saved'], 'refused with no field named: "Its settings were refused", caution, and no action');
await studio.says('jira', { code: 'unreachable', host: 'northwind.atlassian.net' });
await lineIs(a, 'jira', "Can't reach northwind.atlassian.net");
eq(await tone(a, 'jira'), '', 'the service away: "Can\'t reach <host>", muted');
await shootState('unreachable');
await studio.says('jira', { code: 'unreachable' });
await lineIs(a, 'jira', "Can't reach its service");
ok(true, 'with no host it can name: "Can\'t reach its service"');
await studio.says('jira', { code: 'missing' });
await lineIs(a, 'jira', 'Its files are missing');
eq([await tone(a, 'jira'), await bodyParts(a, 'jira'), await acts(a, 'jira'), await text(a, '#ao-by-jira'), await a.evalJs(`document.querySelector('#ao-jira .ac-hd .ao-ic').textContent + '|' + !!document.querySelector('#ao-jira .ac-hd .ao-ic img')`)],
  ['warn', ['Floors', 'end'], ['Add again…'], '', 'J|false'], 'its files gone: "Its files are missing", with "Add again…" in the foot; the open card is Floors and the last line, with the letter tile and no version');
await shootState('missing');
await studio.says('jira', { code: 'ok' });
await lineIs(a, 'jira', '2 floors');
await a.press('#ao-sw-jira');
await until(a, `document.querySelector('#ao-jira').dataset.state === 'off'`, 'switched off');
eq([await line(a, 'jira'), (await rowOf('jira')).on], ['', false], 'off: no line, the switch says it');
await shootState('off');
await a.press('#ao-sw-jira');
await lineIs(a, 'jira', '2 floors');
ok((await rowOf('jira')).on, 'and on again');

// Its computer is not here: the row waits, and a key cannot be given.
console.log('\nits computer away, and back as one from before add-ons');
studio.away = true;
await waitFor(() => studio.quiet, 'the stand-in host has stopped asking');
await sleep(400);
db.prepare(`UPDATE hosts SET last_seen = datetime('now', '-10 minutes') WHERE host_id = 'studio'`).run();
await lineIs(a, 'jira', 'Waiting for Studio Mac', 15000);
eq([await tone(a, 'jira'), await acts(a, 'jira'), await a.evalJs(`document.querySelector('#ao-rep-jira-token').disabled`)], ['', [], true],
  'its computer away: "Waiting for Studio Mac", muted, no action; Replace is held');
await shootState('waiting-host');
await forward(w);
await barIs(w, 'Waiting for Studio Mac');
eq(await J(w, `(() => { const l = document.querySelector('#vw-line'); const p = document.querySelector('#vw-floor'); return [!!document.querySelector('#vw-cover'), document.querySelector('#vw-frame').classList.contains('under'), l.nextElementSibling?.id ?? null, Math.round(p.getBoundingClientRect().left - l.getBoundingClientRect().right)]; })()`),
  [false, false, 'vw-floor', 9], 'in its window that covers nothing either: the bar says "Waiting for Studio Mac" straight before the floor picker');
await both(w, 'window-bar-line-picker');
await a.front();
// Back, but as a host from before add-ons: it registers without `addons`.
studio.addons = 0;
studio.last = 0;
studio.away = false;
await lineIs(a, 'jira', 'Studio Mac needs an update', 15000);
if (CONTAINER) {
  await waitFor(async () => (await api('/api/state')).body?.update?.host?.name === 'Studio Mac', 'the board names Studio Mac as the computer its own update reaches');
  await a.evalJs(`document.getElementById('refresh-now').click()`);
  await until(a, `!!document.querySelector('#ao-upd-jira')`, 'the card has its action', 15000);
  eq([await tone(a, 'jira'), await acts(a, 'jira')], ['warn', ['Check for updates']],
    'a host too old: "Studio Mac needs an update", caution; Check for updates is in the foot, because this board\'s own update is that computer\'s');
  await shootState('host-old');
  // The same computer, no longer the one beside this board: the check would update another.
  studio.container = null;
  studio.last = 0;
  await waitFor(async () => (await api('/api/state')).body?.update?.host === null, 'the board no longer names that computer as its own');
  await a.evalJs(`document.getElementById('refresh-now').click()`);
  await until(a, `!document.querySelector('#ao-upd-jira')`, 'the button goes', 15000);
  eq([await line(a, 'jira'), await acts(a, 'jira')], ['Studio Mac needs an update', []], 'for a computer that check would not update there is no button: the line names the computer');
  await shootState('host-old-another');
  studio.container = CONTAINER;
} else console.log('  (no BOARD_CONTAINER: which computer Check for updates is drawn for was not run)');
await forward(w);
await coverIs(w, 'Studio Mac needs an update.');
eq(await cover(w), ['Studio Mac needs an update.', 'Open Settings'], 'in its window a host too old is a cover: "Studio Mac needs an update." with Open Settings');
await both(w, 'window-cover-host-old');
await a.front();
studio.addons = 1;
studio.last = 0;
await lineIs(a, 'jira', '2 floors', 20000);
ok(true, 'the host back and current, the row is its floors again');
if (CONTAINER) {
  console.log('\none computer, and it is not the one this page is looked at on');
  const firstDoes = (sel) => a.evalJs(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`);
  if (!(await has(a, '#ao-body-jira'))) await pressed(a, '#ao-press-jira');
  await waitFor(async () => (await api('/api/state')).body?.update?.host?.name === 'Studio Mac', 'the board names Studio Mac as its own computer');
  await a.evalJs(`document.getElementById('refresh-now').click()`);
  await until(a, `document.querySelector('#ao-body-jira .ao-does li')?.textContent === 'Runs a program on this computer'`, 'what it does says this computer', 15000);
  ok(true, 'on the computer this board\'s container runs beside, seen at this computer\'s own address: "Runs a program on this computer"');
  // The same computer, no longer the one beside this board: the page cannot know it is looked at on it.
  studio.container = null;
  studio.last = 0;
  await waitFor(async () => (await api('/api/state')).body?.update?.host === null, 'the board no longer names that computer as its own');
  await a.evalJs(`document.getElementById('refresh-now').click()`);
  await until(a, `document.querySelector('#ao-body-jira .ao-does li')?.textContent === 'Runs a program on Studio Mac'`, 'what it does names the computer', 15000);
  eq([await firstDoes('#ao-body-jira .ao-does li'), await line(a, 'jira'), (await api('/api/addons')).body.can_add.length], ['Runs a program on Studio Mac', '2 floors', 1],
    'with one computer that the page does not know to be its own, what it does names it: "Runs a program on Studio Mac"; the row\'s line stays "2 floors"');
  await a.evalJs(`document.querySelector('#ao-jira').scrollIntoView({ block: 'center' })`);
  await both(a, 'one-computer-not-this-open-row', '#ao-jira');
  await giveA.choose('#ao-zip', zipOnDisk('trello', filesOf(GIVE.trello)));
  await setupOpen(a, 'trello');
  eq((await setupDoes(a))[0], 'Runs a program on Studio Mac', 'and so does a setup, where a person agrees to it: "Runs a program on Studio Mac"');
  await both(a, 'browser-setup-computer-named', null);
  await pressed(a, '#as-cancel');
  await setupGone(a);
  await pressed(a, '#ao-press-jira');
  studio.container = CONTAINER;
  studio.last = 0;
  await waitFor(async () => (await api('/api/state')).body?.update?.host?.name === 'Studio Mac', 'the board names Studio Mac as its own computer again');
  await a.evalJs(`document.getElementById('refresh-now').click()`);
  await until(a, `document.querySelector('#ao-body-jira .ao-does li')?.textContent === 'Runs a program on this computer'`, 'and it is "this computer" again', 15000);
} else console.log('  (no BOARD_CONTAINER: "this computer" against a computer\'s name was not run)');
// A board older than the add-on asks for (the row's manifest, as a later version of it would say).
const man = JSON.parse(db.prepare(`SELECT manifest FROM addons WHERE id = 'jira'`).get().manifest);
db.prepare(`UPDATE addons SET manifest = ? WHERE id = 'jira'`).run(JSON.stringify({ ...man, compatibility: { orchestratinator: '>=9.1.0' } }));
await lineIs(a, 'jira', 'Needs Orchestratinator 9.1', 15000);
eq([await tone(a, 'jira'), await a.evalJs(`document.querySelector('#ao-sw-jira').disabled`), await acts(a, 'jira')], ['warn', true, ['Check for updates']],
  'needing a newer board: "Needs Orchestratinator 9.1", caution, the switch held, and Check for updates in the foot');
await shootState('needs-board');
await forward(w);
await coverIs(w, 'Jira needs Orchestratinator 9.1.');
eq(await cover(w), ['Jira needs Orchestratinator 9.1.', 'Open Settings'], 'in its window: "Jira needs Orchestratinator 9.1." with Open Settings');
await both(w, 'window-cover-needs-board');
await a.front();
db.prepare(`UPDATE addons SET manifest = ? WHERE id = 'jira'`).run(JSON.stringify(man));
await lineIs(a, 'jira', '2 floors', 15000);

/* ---------- a second one ---------- */

console.log('\na second one: one row is open at a time');
if (!(await has(a, '#ao-body-jira'))) await pressed(a, '#ao-press-jira');
await giveA.choose('#ao-zip', zipOnDisk('trello', filesOf(GIVE.trello)));
await setupOpen(a, 'trello');
eq([await has(a, '#ao-body-jira'), await setupDoes(a), await a.evalJs(`document.querySelector('#ab-row-trello .ao-ic.big').textContent`)], [false, ['Runs a program on this computer', 'Adds tools for your agents', "Doesn't say which sites it connects to"], 'T'], 'a setup opened closes the row that was open; a program that names no site: the silence is said; with no icon the tile is the name\'s first letter');
await pressed(a, '#as-fl-2');
await pressed(a, '#as-add');
await setupGone(a);
await until(a, `!!document.querySelector('#ao-trello')`, 'added');
const trello = await rowOf('trello');
await lineIs(a, 'trello', 'mobile-app');
eq([trello.floors, trello.all_floors, (await api('/api/addons')).body.addons.map((x) => x.id), await J(a, `[...document.querySelectorAll('#ao-list .ao.open')].length`)], [['mobile-app'], false, ['jira', 'trello'], 0], 'it is on the one floor ticked, last of the rows, and closed');
await pressed(a, '#ao-press-trello');
await until(a, `!!document.querySelector('#ao-body-trello')`, 'opened');

/* ---------- Remove ---------- */

console.log('\nRemove asks in place');
await pressed(a, '#ao-rm-trello');
await until(a, `!!document.querySelector('#ao-ask-trello')`, 'the foot asks');
eq(await J(a, `[document.querySelector('#ao-ask-trello').textContent, ...[...document.querySelectorAll('#ao-ft-trello button')].map((b) => b.textContent + '/' + b.className)]`), ['Remove Trello?', 'Cancel/btn', 'Confirm/btn dg'], 'with nothing saved: "Remove Trello?", Cancel and Confirm');
await pressed(a, '#ao-rm-no-trello');
await until(a, `!!document.querySelector('#ao-rm-trello')`, 'Cancel puts the foot back');
ok((await rowOf('trello')) !== null, 'Cancel removes nothing');
eq(await J(a, `['key', 'secret'].map((k) => [document.querySelector('#ao-in-trello-' + k).type, document.querySelector('#ao-in-trello-' + k).getAttribute('placeholder')])`), [['password', 'Optional'], ['password', 'Optional']], 'a key that is not required reads "Optional" while its field is empty too');
// Two secrets saved: "its saved keys".
for (const k of ['key', 'secret']) { await a.press(`#ao-in-trello-${k}`); await a.type(`value-${k}`); await pressed(a, `#ao-save-trello-${k}`); await until(a, `!!document.querySelector('#ao-saved-trello-${k}')`, `${k} saved`); }
await pressed(a, '#ao-rm-trello');
await until(a, `!!document.querySelector('#ao-ask-trello')`, 'the foot asks');
eq(await text(a, '#ao-ask-trello'), 'Remove Trello and its saved keys?', 'with two secrets saved: "Remove Trello and its saved keys?"');
await pressed(a, '#ao-rm-no-trello');
await pressed(a, '#ao-press-jira');
await pressed(a, '#ao-rm-jira');
await until(a, `!!document.querySelector('#ao-ask-jira')`, 'Jira\'s foot asks');
eq(await text(a, '#ao-ask-jira'), 'Remove Jira and its saved API token?', 'with one: "Remove Jira and its saved API token?", the field\'s own label');
await a.evalJs(`document.querySelector('#ao-jira').scrollIntoView({ block: 'center' })`);
await both(a, 'remove-confirm', '#ao-jira');
await pressed(a, '#ao-rm-no-jira');
await pressed(a, '#ao-press-trello');
await pressed(a, '#ao-rm-trello');
// A Remove the board does not take (only the board can fail one: the answer is given by the check).
await answerNext(a, '/api\\/addons\\/remove/', 500, {});
await sleep(700);   // (past the moment in which Confirm takes no press)
await pressed(a, '#ao-rm-yes-trello');
await until(a, `document.querySelector('#ao-ask-trello')?.textContent === 'Not removed. Try again.'`, 'the foot says it was not removed');
eq([await J(a, `[...document.querySelectorAll('#ao-ft-trello button')].map((b) => [b.textContent, b.disabled])`), (await rowOf('trello')) !== null, await inText(a, '#ao-ask-trello')], [[['Cancel', false], ['Confirm', false]], true, true],
  'a Remove that is not taken: "Not removed. Try again." in the question\'s place, in the text\'s ink, with Cancel and Confirm still there (the answer given by the check)');
await a.evalJs(`document.querySelector('#ao-trello').scrollIntoView({ block: 'center' })`);
await both(a, 'remove-not-taken', '#ao-trello');
await a.press('#ao-f-trello--does');
await until(a, `document.querySelector('#ao-ask-trello')?.textContent === 'Remove Trello and its saved keys?'`, 'at the next press the question is back');
ok(true, 'at the next press the question is back');
await pressed(a, '#ao-rm-yes-trello');
await until(a, `!document.querySelector('#ao-trello')`, 'the row is gone');
await waitFor(() => S.ops('remove').some((p) => p.id === 'trello'), 'its host is told to take it away');
eq([(await rowOf('trello')), await text(a, '#set-addons .bld-total')], [null, '1'], 'Remove: the row is gone from the page and the board, and its host is told');

/* ---------- two computers ---------- */

console.log('\ntwo computers: the computer is named');
const mini = makeHost('mini', 'Mac mini');
await waitFor(async () => (await api('/api/addons')).body.can_add.length === 2, 'the board lists two computers');
await lineIs(a, 'jira', '2 floors on Studio Mac', 15000);
ok(true, 'with two computers the row names its own: "2 floors on Studio Mac"');
if (!(await has(a, '#ao-body-jira'))) await pressed(a, '#ao-press-jira');
eq(await text(a, '#ao-body-jira .ao-does li'), CONTAINER ? 'Runs a program on this computer' : 'Runs a program on Studio Mac', CONTAINER
  ? 'what it does still says "Runs a program on this computer": with two computers this one is still the one the page is looked at on'
  : 'and so does what it does: "Runs a program on Studio Mac"');
await addFile('folder-viewer', { host: 'mini' });
await until(a, `!!document.querySelector('#ao-folder-viewer')`, 'the row for one on the second computer', 20000);
await pressed(a, '#ao-press-folder-viewer');
await until(a, `!!document.querySelector('#ao-body-folder-viewer')`, 'opened');
const fv = await rowOf('folder-viewer');
eq([fv.host_id, fv.computer, await line(a, 'folder-viewer'), await bodyParts(a, 'folder-viewer')], ['mini', 'Mac mini', '', ['What it does', 'end']], 'an add-on with no tools for agents has an empty line, and an open card with no settings and no Floors');

/* ---------- the header with several views ---------- */

console.log('\nthe header with two or more views: the popout');
await a.front();
await addFile('mute');
await closeSettings(a);
await until(a, `document.querySelector('#hdr-group').firstElementChild?.dataset.hpop === 'addons'`, 'with three views the icon has a popout', 15000);
eq(await J(a, `(() => { const b = document.querySelector('#hdr-group').firstElementChild; return [b.title, b.hasAttribute('data-addon'), b.querySelector('use').getAttribute('href'), !!b.querySelector('.ib-badge')]; })()`), ['Add-ons', false, '#hdr-addons', false], 'the same glyph, with no count');
const listReads = await asked(a, '/GET \\.\\/api\\/addons$/');
await sleep(2600);
eq(await asked(a, '/GET \\.\\/api\\/addons$/'), listReads, 'with the popout shut the header asks nothing about add-ons (2.6 s, a poll of the floor and one of the board)');
await a.press('#hdr-group [data-hpop="addons"]');
await until(a, `!document.getElementById('hdr-pop').hidden && document.querySelectorAll('#hdr-pop .hp-row').length === 3`, 'the popout opens with a row for each');
await until(a, `document.querySelectorAll('#hdr-pop .hp-row .ao-ic img').length === 2`, 'its rows have their icons');
eq(await asked(a, '/GET \\.\\/api\\/addons$/'), listReads + 1, 'opened, the popout reads the icons from /api/addons, once');
eq(await J(a, `[document.querySelector('#hdr-pop h3').textContent, [...document.querySelectorAll('#hdr-pop .hp-row')].map((r) => [r.querySelector('.hp-nm').textContent, !!r.querySelector('.ao-ic img'), r.querySelector('.ao-ic').textContent]), document.querySelector('#hdr-pop .hp-ft .hp-link').textContent]`),
  ['Add-ons', [['Jira', true, ''], ['Folder viewer', true, ''], ['Mute', false, 'M']], 'Manage in Settings'], 'a row for each, icon and name, and "Manage in Settings" at the foot');
await both(a, 'header-three', null);
await a.press('#hdr-pop .hp-row[data-addon="folder-viewer"]');
const fw = await attach((u) => /\/addon\?id=folder-viewer$/.test(u), { port: CDP });
await until(fw, `!!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'its view loads');
eq([await fw.evalJs(`document.title`), await has(fw, '#vw-floor'), await a.evalJs(`document.getElementById('hdr-pop').hidden`)], ['Folder viewer', false, true], 'a row opens that add-on\'s window and closes the popout; a view of the whole board is titled by its name alone, with no picker');
// Open Settings opens the window's own add-on, not the first one in need.
await S.says('jira', { code: 'not_answering' });
await mini.says('folder-viewer', { code: 'missing' });
await forward(fw);
await coverIs(fw, "Folder viewer's files are missing.");
await noteOpens(fw);
await fw.press('#vw-act');
const sPage2 = await attach((u) => u.startsWith(`${base}/`) && !/#|\/addon\?id=|settings=1|hub\.js/.test(u), { port: CDP });
await until(sPage2, `document.getElementById('settings-dlg')?.open === true && !!document.querySelector('#ao-list .ao.open')`, 'Open Settings from the second add-on\'s window', 15000);
eq([await J(fw, `window.__opened`), await J(sPage2, `[...document.querySelectorAll('#ao-list .ao.open')].map((r) => r.id)`), await sPage2.evalJs(`document.querySelector('#ao-jira').dataset.state`)], [[['./?settings=addons&addon=folder-viewer', '_blank']], ['ao-folder-viewer'], 'not_answering'],
  'Open Settings from a window opens that window\'s own add-on (./?settings=addons&addon=folder-viewer), though one before it in the list needs something too');
await sPage2.close();
await mini.says('folder-viewer', null);
await S.says('jira', null);
await fw.close();
await a.front();
await S.says('jira', { code: 'refused', field: 'token' });
await a.press('#hdr-group [data-hpop="addons"]');
await until(a, `!document.getElementById('hdr-pop').hidden`, 'the popout again');
await a.press('#hdr-pop .hp-link');
await until(a, `document.getElementById('settings-dlg').open && !!document.querySelector('#ao-jira')`, '"Manage in Settings" opens Settings');
ok(await a.evalJs(`(() => { const r = document.querySelector('#set-addons').getBoundingClientRect(); const d = document.getElementById('settings-dlg').getBoundingClientRect(); return r.top >= d.top && r.top < d.bottom; })()`), '"Manage in Settings" opens Settings with the Add-ons section in sight');
await until(a, `document.querySelector('#ao-jira')?.classList.contains('open') && document.activeElement?.id === 'ao-in-jira-token' && !!document.querySelector('#ao-ok-jira-token')`, 'the row in need is open, its field focused');
ok(true, 'from the Add-ons popout\'s "Manage in Settings" the row in need opens with its field focused: it counts as coming for add-ons (only ⚙ leaves the focus alone)');
await pressed(a, '#ao-no-jira-token');
await S.says('jira', null);
await lineIs(a, 'jira', '2 floors on Studio Mac', 15000);

console.log('\na view that never speaks');
await closeSettings(a);
await a.press('#hdr-group [data-hpop="addons"]');
await until(a, `!document.getElementById('hdr-pop').hidden`, 'the popout');
const t0 = Date.now();
await a.press('#hdr-pop .hp-row[data-addon="mute"]');
const mw = await attach((u) => /\/addon\?id=mute$/.test(u), { port: CDP });
await mw.resize(900, 700);
await until(mw, `!!document.querySelector('#vw-wait .pspin')`, 'a quiet spinner while it loads', 4000);
ok(!(await has(mw, '#vw-cover')) && await mw.evalJs(`document.querySelector('#vw-frame').classList.contains('under')`), 'loading: a quiet spinner, and the view not shown before it has said ready');
await until(mw, `document.querySelector('#vw-cover .lw-empty-title')?.textContent === "Mute isn't answering."`, 'after 10 s with no word: "Mute isn\'t answering."', 15000);
const took = Date.now() - t0;
ok(took > 9000 && took < 15000 && await text(mw, '#vw-cover button') === 'Reload', `no word from the frame in 10 s: "Mute isn't answering." with Reload (${(took / 1000).toFixed(1)} s after the press)`);
await both(mw, 'window-not-answering');
await mw.press('#vw-act');
await until(mw, `!document.querySelector('#vw-cover') && !!document.querySelector('#vw-frame')`, 'Reload loads it again');
ok(true, 'Reload loads the view again');
await mw.close();
await a.front();

/* ---------- the template's own view ---------- */

if (TEMPLATE_DIR) {
  console.log('\nthe template\'s own view, in both themes');
  S.state.sample = { code: 'ok' };
  await addFile('sample', { floors: ['site-rebuild'] });
  await a.evalJs(`document.getElementById('refresh-now').click()`);
  await until(a, `!!document.querySelector('#hdr-group [data-hpop="addons"]')`, 'the header\'s popout button');
  await sleep(1200);
  await a.press('#hdr-group [data-hpop="addons"]');
  await until(a, `!document.getElementById('hdr-pop').hidden && !!document.querySelector('#hdr-pop .hp-row[data-addon="sample"]')`, 'the popout lists the template', 15000);
  await a.press('#hdr-pop .hp-row[data-addon="sample"]');
  const tw = await attach((u) => /\/addon\?id=sample$/.test(u), { port: CDP });
  await tw.resize(900, 700);
  await tw.scheme('light');
  await until(tw, `!!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'the template\'s view loads');
  // Shown at its `ready`; its field and button are off until the `init` that answers it (typed into sooner, once in five runs, nothing was sent).
  await sleep(600);
  // Its field and its Echo button, by where its own sheet puts them under the bar.
  await tw.press({ x: 200, y: 40 + 28 });
  await tw.type('from the board');
  await tw.press({ x: 900 - 14 - 25, y: 40 + 28 });
  await waitFor(() => S.calls.some((c) => c.tool === 'echo' && c.arguments?.text === 'from the board'), 'the view\'s Echo reaches its computer');
  await sleep(600);
  ok(true, 'the template\'s own view.html loads in the window, and its Echo goes round to its computer');
  await both(tw, 'window-template');
  await tw.close();
  await api('/api/addons/remove', { id: 'sample' });
  delete S.state.sample;
  await a.front();
  await a.evalJs(`document.getElementById('refresh-now').click()`);
} else console.log('\n(no TEMPLATE_DIR: the template\'s own view was not opened)');

/* ---------- ten ---------- */

console.log('\nten added');
for (let i = 1; i <= 6; i++) await addFile(`more-${i}`, { floors: i % 2 ? 'all' : ['site-rebuild'] });
await addFile('trello', { floors: ['docs-site', 'mobile-app', 'data-pipeline'] });
await openSettings(a);
await until(a, `document.querySelectorAll('#ao-list > .ao').length === 10`, 'ten rows', 15000);
eq([await text(a, '#set-addons .bld-total'), await J(a, `[...document.querySelectorAll('#ao-list > .ao')].map((r) => r.id.slice(3))`)], ['10', ['jira', 'folder-viewer', 'mute', 'more-1', 'more-2', 'more-3', 'more-4', 'more-5', 'more-6', 'trello']], 'ten rows, in the order they were added, and the total says ten');
if (!(await has(a, '#ao-body-jira'))) await pressed(a, '#ao-press-jira');
eq(await a.evalJs(`document.querySelectorAll('#ao-list .ao.open').length`), 1, 'one row open at a time');
await a.evalJs(`document.querySelector('#set-addons').scrollIntoView({ block: 'start' })`);
await a.shot(`${shots}/section-ten-light.png`, '#set-addons', { scale: 2, beyond: true });
await a.scheme('dark'); await sleep(150);
await a.shot(`${shots}/section-ten-dark.png`, '#set-addons', { scale: 2, beyond: true });
await a.scheme('light');
await a.shot(`${shots}/settings-whole-light.png`, null, { scale: 1 });
eq(await J(a, `['#ao-in-jira-verbose', '#ao-fl-jira-all'].map((s) => { const e = document.querySelector(s); return Math.round(e.getBoundingClientRect().left - e.closest('.ao-f').getBoundingClientRect().left); })`), [0, 0], 'the Verbose box and the Floors boxes stand at the left edge of their own columns');
const RULES = ['.ac .btn.dg:hover:not(:disabled)', '.hpop .hp-btn.dg:hover'];
eq(await J(a, `(() => { const want = ${JSON.stringify(RULES)}; const out = {}; for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch { continue; } for (const r of rules) if (want.includes(r.selectorText)) out[r.selectorText] = [r.style.getPropertyValue('color'), r.style.getPropertyValue('background')]; } return want.map((k) => out[k] ?? null); })()`),
  [['var(--on-block)', 'var(--block)'], ['var(--on-block)', 'var(--block)']], 'Remove under the pointer is --on-block on --block, on a card and in the header\'s popouts');
const inks = [];
for (const scheme of ['light', 'dark']) {
  await a.scheme(scheme);
  await sleep(150);
  const [ink, fill] = await J(a, `(() => { const p = document.createElement('span'); p.style.cssText = 'color: var(--on-block); background-color: var(--block)'; document.body.append(p); const cs = getComputedStyle(p); const out = [cs.color, cs.backgroundColor]; p.remove(); return out; })()`);
  inks.push([scheme, Math.round(contrast(ink, fill) * 100) / 100]);
}
await a.scheme('light');
ok(inks.every(([, c]) => c >= 4.5), `and that ink on that fill is at least 4.5:1 in both themes (${inks.map(([k, c]) => `${k} ${c}:1`).join(', ')})`);
// The whole of Settings as a 1280 × 720 screen has it, ten added and one open.
await a.resize(1280, 720);
await a.evalJs(`document.querySelector('#set-addons').scrollIntoView({ block: 'start' })`);
await both(a, 'settings-1280x720-ten', null, { scale: 1 });
await a.resize(1280, 900);
await closeSettings(a);

/* ---------- the app's tab, with rows ---------- */

console.log('\nthe desktop app\'s tab, with rows');
await tab.front();
// The app's side of a view's Open Settings: the tab's own address, naming the add-on.
await S.says('jira', { code: 'refused', field: 'token' });
await mini.says('folder-viewer', { code: 'missing' });
await tab.goto(`${base}/?settings=1&section=addons&addon=folder-viewer`);
await until(tab, `document.querySelectorAll('#ao-list > .ao').length === 10 && !!document.querySelector('#ao-list .ao.open')`, 'the tab lists the ten, one open', 15000);
eq([await J(tab, `[...document.querySelectorAll('#ao-list .ao.open')].map((r) => r.id)`), await tab.evalJs(`document.querySelector('#ao-jira').dataset.state`)], [['ao-folder-viewer'], 'refused'],
  'on the app\'s tab, /?settings=1&section=addons&addon=<id> opens that add-on\'s row, though one before it in the list needs something too');
await mini.says('folder-viewer', null);

console.log('\nthe app\'s pane covered and uncovered while a row is open');
// Two in need, the first in the list and the last: the last one's row is the one the address names.
await S.says('trello', { code: 'refused', field: 'key' });
await tab.goto(`${base}/?settings=1&section=addons&addon=trello`);
await until(tab, `document.querySelectorAll('#ao-list > .ao').length === 10 && document.activeElement?.id === 'ao-in-trello-key'`, 'the tab opens the row it was asked for, its field focused', 15000);
await tab.type('half-a-key');
await tab.evalJs(`window.__vis = []; document.addEventListener('visibilitychange', () => window.__vis.push(document.visibilityState)); 'ok'`);
// Hidden and visible as Chrome itself makes a tab: another page is brought in front of it, then it is brought back.
const away = async () => { await a.front(); await until(tab, `document.visibilityState === 'hidden'`, 'the tab is hidden behind another page'); };
const back = async () => { const n = await asked(tab, '/GET \\.\\/api\\/addons$/'); await tab.front(); await until(tab, `document.visibilityState === 'visible' && window.__asked.filter((x) => /GET \\.\\/api\\/addons$/.test(x)).length > ${n}`, 'the tab is visible again and has read the list', 15000); await sleep(3500); };
await away();
await back();
eq([await J(tab, `window.__vis`), await J(tab, `[...document.querySelectorAll('#ao-list .ao.open')].map((r) => r.id)`), await tab.evalJs(`document.querySelector('#ao-in-trello-key')?.value ?? null`), await tab.evalJs(`document.activeElement?.id ?? null`), await tab.evalJs(`document.querySelector('#ao-jira').dataset.state`)],
  [['hidden', 'visible'], ['ao-trello'], 'half-a-key', 'ao-in-trello-key', 'refused'],
  'the pane hidden and shown again with a row open (a real visibilitychange, 3.5 s past the read that follows): the same row is open, what was typed is in its field, and the focus is where it was, though a row before it in the list needs something too');
await tab.evalJs(`document.querySelector('#ao-in-trello-key').value = ''; 'ok'`);
await pressed(tab, '#ao-press-trello');
await until(tab, `!document.querySelector('#ao-list .ao.open')`, 'the row is closed by the person');
await away();
await back();
eq(await J(tab, `[...document.querySelectorAll('#ao-list .ao.open')].map((r) => r.id)`), ['ao-jira'], 'shown again with no row open, the first row in need opens by itself, as when the tab is first shown');
await S.says('trello', null);
// What a button does is in the foot: such a card stays closed, and is acted on closed.
await S.says('jira', { code: 'not_answering', said: 'Error: exit 1' });
await tab.goto(`${base}/?settings=1&section=addons`);
await lineIs(tab, 'jira', "Isn't answering", 15000);
await sleep(1200);
const checked0 = S.ops('check').filter((p) => p.id === 'jira').length;
eq([await J(tab, `document.querySelectorAll('#ao-list .ao.open').length`), await acts(tab, 'jira')], [0, ['Try again', 'It said: Error: exit 1']], 'one whose action is a button does not open by itself: Try again and "It said: …" are on the closed card');
await both(tab, 'tab-ten-one-not-answering', '#set-page');
await pressed(tab, '#ao-check-jira');
await waitFor(() => S.ops('check').filter((p) => p.id === 'jira').length === checked0 + 1, 'the closed card\'s Try again asks its computer');
await sleep(600);
eq(await J(tab, `document.querySelectorAll('#ao-list .ao.open').length`), 0, 'pressed there it asks its computer, and the card stays closed');
await S.says('jira', { code: 'refused', field: 'token' });
await tab.goto(`${base}/?settings=1&section=addons`);
await until(tab, `document.querySelectorAll('#ao-list > .ao').length === 10 && document.activeElement?.id === 'ao-in-jira-token' && !!document.querySelector('#ao-ok-jira-token')`, 'the tab opens the row in need, its field focused', 15000);
ok(true, 'on the app\'s tab with no add-on named, the first row in need opens with its refused field on Replace, and that field has the focus');
await S.says('jira', null);
await lineIs(tab, 'jira', '2 floors on Studio Mac', 15000);
await pressed(tab, '#ao-no-jira-token');
await until(tab, `document.querySelectorAll('#ao-list > .ao').length === 10`, 'the tab lists the ten', 15000);
ok(!(await has(tab, '#ao-fold')), 'with rows there is still no fold on the tab');
eq(await tabBox(tab), TAB_BOX, 'and with rows the section stands where it did with none: 2 px over the heading, its edges at 28');
for (const id of ['more-1', 'more-2', 'more-3', 'more-4', 'more-5', 'more-6', 'trello', 'mute', 'folder-viewer']) await api('/api/addons/remove', { id });
await until(tab, `document.querySelectorAll('#ao-list > .ao').length === 1`, 'one row left', 15000);
if (await has(tab, '#ao-body-jira')) await pressed(tab, '#ao-press-jira');
eq(await headAt(tab), headNone, 'and the tab\'s heading stands with one add-on where it stood with none: the same baseline for its words, in a row 30 px high at least');

/* ---------- a permission for an add-on's tool ---------- */

console.log('\na permission for an add-on\'s tool');
await f.front();
for (const [agent, seat] of [['dev', 0], ['ops', 1], ['qa', 2]]) {
  db.prepare(`INSERT OR REPLACE INTO agents (channel, agent, last_seen) VALUES ('site-rebuild', ?, datetime('now'))`).run(agent);
  db.prepare(`INSERT OR REPLACE INTO personas (channel, agent, seat, assigned_at) VALUES ('site-rebuild', ?, ?, datetime('now'))`).run(agent, seat);
  db.prepare(`INSERT OR REPLACE INTO hosted_desks (channel, agent, host_id, cwd, window_id, outside_pid, sdk_session_id, state, updated_at) VALUES ('site-rebuild', ?, 'studio', ?, ?, NULL, ?, 'idle', datetime('now'))`).run(agent, `/w/${agent}`, `${agent}-window`, `sess-${agent}`);
}
S.desks = ['dev', 'ops', 'qa'].map((agent) => ({ channel: 'site-rebuild', agent, cwd: `/w/${agent}`, window: `${agent}-window`, session_id: `sess-${agent}` }));
await S.register();
const TOOL = 'mcp__addon-jira__search_issues';
// Claude Code's own rows: its "don't ask again" names the tool in full.
const rowsFor = (what) => [{ n: 1, text: 'Yes' }, { n: 2, text: `Yes, and don't ask again for ${what}` }, { n: 3, text: 'No' }];
const MARKS = 'Bash: rm *.tmp ~/old_logs `date +%F`';
await S.send([{ type: 'ask', channel: 'site-rebuild', agent: 'dev', session_id: 'sess-dev', request_id: 'ao-1', kind: 'permission', tool: TOOL, tool_input: { q: 'open bugs' }, summary: 'Search issues: q: "open bugs"', options: rowsFor(TOOL) }]);
await S.send([{ type: 'ask', channel: 'site-rebuild', agent: 'ops', session_id: 'sess-ops', request_id: 'ao-2', kind: 'permission', tool: 'Bash', tool_input: { command: 'npm run test_all' }, summary: 'Bash: npm run test_all', options: rowsFor('npm run commands') }]);
await S.send([{ type: 'ask', channel: 'site-rebuild', agent: 'qa', session_id: 'sess-qa', request_id: 'ao-3', kind: 'permission', tool: 'Bash', tool_input: { command: 'rm *.tmp ~/old_logs `date +%F`' }, summary: MARKS, options: rowsFor('rm commands') }]);
const perm = await waitFor(async () => (await api('/api/floor')).body.channels.find((c) => c.channel === 'site-rebuild')?.desks.find((d) => d.agent === 'dev')?.permission, 'the board has the permission');
eq(perm.addon, { id: 'jira', name: 'Jira', tool: 'search_issues' }, '(the board names the add-on beside the unchanged tool)');
await f.goto(base);
await until(f, `!!document.querySelector('svg.room[data-channel="site-rebuild"] .desk[data-agent="dev"]')`, 'the desk is drawn', 15000);
await f.click('svg.room[data-channel="site-rebuild"] .desk[data-agent="dev"] .deskHit');
await until(f, `document.getElementById('floor-panel')?.dataset.agent === 'dev' && !!document.querySelector('#floor-panel .p-alert .p-addon')`, 'the desk\'s panel draws the permission');
eq(await J(f, `(() => { const s = document.querySelector('#floor-panel .p-alert .p-addon'); return [s.textContent, s.title, /mcp__/.test(document.querySelector('#floor-panel .p-alert').innerText)]; })()`), ['Jira · search_issues', TOOL, false],
  'an add-on\'s tool is drawn "Jira · search_issues" with the full mcp__ name as its title, and the machinery is not in the words');
ok(/^permission request — Jira · search_issues: q: "open bugs"/.test(await text(f, '#floor-panel .p-alert')), 'as "permission request — Jira · search_issues", then what it is asked to do, as the host says it', await text(f, '#floor-panel .p-alert'));
eq(await J(f, `(() => { const b = [...document.querySelectorAll('#floor-panel .p-alert .p-more .p-choice')]; const s = b[0]?.querySelector('.p-addon'); return [b.map((x) => x.textContent), b[0]?.title, s?.textContent ?? null, s?.title ?? null, b[0]?.dataset.choice]; })()`),
  [["Yes, and don't ask again for Jira · search_issues"], `Yes, and don't ask again for ${TOOL}`, 'Jira · search_issues', TOOL, '2'],
  'the option Claude Code words with the tool\'s full name reads "Yes, and don\'t ask again for Jira · search_issues", the full name as its title; what a press sends is still the option\'s number');
await both(f, 'permission-addon', '#floor-panel .p-alert');
await f.click('svg.room[data-channel="site-rebuild"] .desk[data-agent="ops"] .deskHit');
await until(f, `document.getElementById('floor-panel')?.dataset.agent === 'ops' && /Bash/.test(document.querySelector('#floor-panel .p-alert')?.innerText ?? '')`, 'the other desk\'s panel');
ok(/^permission request — Bash: npm run test_all/.test(await text(f, '#floor-panel .p-alert')) && !(await has(f, '#floor-panel .p-alert .p-addon')), 'any other tool reads as it did: "permission request — Bash: npm run test_all"', await text(f, '#floor-panel .p-alert'));
eq(await J(f, `[...document.querySelectorAll('#floor-panel .p-alert .p-more .p-choice')].map((x) => [x.textContent, x.title])`), [["Yes, and don't ask again for npm run commands", "Yes, and don't ask again for npm run commands"]], 'and so do its options');
const needs = await hooked({ base: `${base}/?needs=1` });
await until(needs, `document.querySelectorAll('.lw-row.k-permission').length === 3`, 'the Needs you window lists the three', 15000);
eq(await J(needs, `[...document.querySelectorAll('.lw-row.k-permission .lw-l2 b')].map((b) => [b.textContent, b.title]).sort()`), [['Permission: Bash', ''], ['Permission: Bash', ''], ['Permission: Jira · search_issues', TOOL]], 'the Needs you window says "Permission: Jira · search_issues" with the full name as its title, and "Permission: Bash" as before');
ok((await J(needs, `[...document.querySelectorAll('.lw-row.k-permission .lw-l3')].map((x) => x.textContent)`)).includes('Jira · search_issues: q: "open bugs"'), 'and under it what the tool is asked to do', await text(needs, 'body'));
ok((await J(needs, `[...document.querySelectorAll('.lw-row.k-permission .lw-l3')].map((x) => x.textContent)`)).includes('Bash: npm run test_all'), 'any tool\'s permission keeps its underscores there: "Bash: npm run test_all"', await text(needs, 'body'));
ok((await J(needs, `[...document.querySelectorAll('.lw-row.k-permission .lw-l3')].map((x) => x.textContent)`)).includes(MARKS), `a permission's line is drawn as it is asked, a command and not a message: ${JSON.stringify(MARKS)} keeps its *, its ~, its _ and its backticks`, await text(needs, 'body'));
ok(!/mcp__/.test(await text(needs, 'body')), 'with no mcp__ name in its words');
await needs.close();
// The option's press: the computer is handed the option's number, whatever its words read.
await f.click('svg.room[data-channel="site-rebuild"] .desk[data-agent="dev"] .deskHit');
await until(f, `document.getElementById('floor-panel')?.dataset.agent === 'dev' && !!document.querySelector('#floor-panel .p-alert .p-more .p-choice')`, 'the add-on\'s permission again');
await f.press('#floor-panel .p-alert .p-more .p-choice');
const sent = await waitFor(() => S.kinds('permission').find((w) => w.payload?.request_id === 'ao-1'), 'the computer is handed the answer');
eq(String(sent.payload.decision), '2', 'pressed, that option is sent as its number (2), as before');

// A long call reads as far as the board keeps it (appideas-designer, 2026-12-26):
// the page cut it at 200, before a Canva edit's new words.
{
  db.prepare(`INSERT OR REPLACE INTO agents (channel, agent, last_seen) VALUES ('site-rebuild', 'art', datetime('now'))`).run();
  db.prepare(`INSERT OR REPLACE INTO personas (channel, agent, seat, assigned_at) VALUES ('site-rebuild', 'art', 3, datetime('now'))`).run();
  db.prepare(`INSERT OR REPLACE INTO hosted_desks (channel, agent, host_id, cwd, window_id, outside_pid, sdk_session_id, state, updated_at) VALUES ('site-rebuild', 'art', 'studio', '/w/art', 'art-window', NULL, 'sess-art', 'idle', datetime('now'))`).run();
  S.desks = [...S.desks, { channel: 'site-rebuild', agent: 'art', cwd: '/w/art', window: 'art-window', session_id: 'sess-art' }];
  await S.register();
  const args = `design_id: "${'D'.repeat(60)}", operations: [{"type":"find_and_replace_text","element_id":"${'e'.repeat(90)}","find_text":"Saved words","replace_text":"Hello"}], finalize: "keep_open"`;
  await S.send([{ type: 'ask', channel: 'site-rebuild', agent: 'art', session_id: 'sess-art', request_id: 'ao-4', kind: 'permission', tool: 'mcp__addon-jira__edit_design', tool_input: {}, summary: `Edit design: ${args}`, options: rowsFor('mcp__addon-jira__edit_design') }]);
  await until(f, `!!document.querySelector('svg.room[data-channel="site-rebuild"] .desk[data-agent="art"] .deskHit')`, 'the fourth desk is drawn', 15000);
  await f.click('svg.room[data-channel="site-rebuild"] .desk[data-agent="art"] .deskHit');
  await until(f, `document.getElementById('floor-panel')?.dataset.agent === 'art' && !!document.querySelector('#floor-panel .p-alert .p-addon')`, 'its panel draws the permission');
  const said = await text(f, '#floor-panel .p-alert');
  ok(args.length > 250 && said.includes(args), 'a long call is read to its end on a desk: the words an edit puts in, and what it does with the draft', said);
  eq(await J(f, `(() => { const a = document.querySelector('#floor-panel .p-alert'); return [a.scrollWidth <= a.clientWidth, document.querySelector('#floor-panel').scrollWidth <= document.querySelector('#floor-panel').clientWidth]; })()`), [true, true], 'and it wraps: nothing runs out of the box or the panel');
  await both(f, 'permission-long', '#floor-panel .p-alert');
}

/* ---------- a call that never comes back, and a removed add-on ---------- */

console.log('\na call that never comes back: 30 seconds, on the page\'s clock');
await w.front();
await w.goto(`${base}/addon?id=jira`);
await until(w, `!!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'the window, reloaded');
mark = S.reports.length;
await sleep(500);
S.order({ do: 'timeout' });
const late = await waitFor(() => S.reported('timeout', mark).at(-1), 'the view reports the call that timed out', 40000);
ok(late.r.ok === false && late.r.code === 'timeout' && late.ms >= 29000 && late.ms < 34000, `a call the host never answers is answered "timeout" after 30 s (${(late.ms / 1000).toFixed(1)} s)`, JSON.stringify(late));

console.log('\na removed add-on\'s window closes');
await a.front();
await api('/api/addons/remove', { id: 'jira' });
await waitFor(async () => !(await targets({ port: CDP })).some((u) => /addon\?id=jira/.test(u)), 'the window closes', 45000);
ok(true, 'removed, its window closes by itself');
await a.evalJs(`document.getElementById('refresh-now').click()`);
await until(a, `!document.querySelector('#hdr-group [data-addon], #hdr-group [data-hpop="addons"]')`, 'and the header\'s icon goes', 15000);
eq(await headerKinds(a), before.header, 'with none left the header is as it was');

/* ---------- an add-on on no floor ---------- */

console.log('\nadded before the board\'s first floor');
// One computer, so a row's line is its floors and nothing after them.
mini.away = true;
await waitFor(() => mini.quiet, 'the second stand-in host has stopped asking');
await sleep(400);
db.prepare(`UPDATE hosts SET last_seen = datetime('now', '-10 minutes') WHERE host_id = 'mini'`).run();
// The stand-in host has desks on one of these floors, and a host's sync
// makes a desk's floor again: it lets them go first, as a person would.
S.desks = [];
await S.register();
for (const c of ['site-rebuild', 'data-pipeline', 'mobile-app', 'docs-site']) {
  const went = await api('/api/admin/channel/delete', { channel: c, confirm: c });
  if (went.status !== 200) throw new Error(`the floor ${c} was not deleted: ${JSON.stringify(went.body)}`);
}
await waitFor(async () => (await api('/api/addons')).body.can_add.length === 1 && ((await api('/api/state')).body?.channels ?? []).length === 0
  && db.prepare('SELECT count(*) n FROM personas').get().n === 0, 'the board has one computer and no floor');
await a.front();
await a.evalJs(`document.getElementById('refresh-now').click()`);
await until(a, `!document.querySelector('.channel')`, 'the board view has no floor', 15000);
await openSettings(a);
const floorLabels = (page, id) => J(page, `[...document.querySelectorAll('#ao-fl-${id} label')].map((l) => [l.textContent.trim(), l.querySelector('input').checked])`);
await a.evalJs(`document.querySelector('#ao-more').scrollIntoView({ block: 'center' })`);
await giveA.choose('#ao-zip', zipOnDisk('trello', filesOf(GIVE.trello)));
await setupOpen(a, 'trello');
eq([await has(a, '#as-f--floors'), await setupFoot(a)], [false, ['1.2.0', ['Cancel', false], ['Add', false]]], 'on a board with no floors the setup draws none, and Add is there');
await pressed(a, '#as-add');
await setupGone(a);
await until(a, `!!document.querySelector('#ao-trello')`, 'added with no floor');
await pressed(a, '#ao-press-trello');
await lineIs(a, 'trello', '0 floors', 15000);
let onNone = await rowOf('trello');
eq([await sentBy(a).then((x) => [x.at(-1)[0], x.at(-1)[1].floors]), onNone.floors, onNone.needs_floor ?? null, await tone(a, 'trello'), await has(a, '#ao-f-trello--floors')], [['add', []], [], null, '', false],
  'Add sent `floors: []`, and it is on none. With no floor on the board at all the row reads "0 floors", muted, and has no Floors list: there is nothing to choose');
await closeSettings(a);

console.log('\nthe board\'s first floor is made: "Choose a floor"');
await makeFloor('first-floor');
await waitFor(async () => (await rowOf('trello')).needs_floor === true, 'the board says the add-on needs a floor');
await a.evalJs(`document.getElementById('refresh-now').click()`);
await until(a, `!!document.querySelector('.channel')`, 'the board view has its floor', 15000);
await a.evalJs(`document.querySelector('#open-settings').focus(); 'ok'`);
await openSettings(a);
await until(a, `!!document.querySelector('#ao-trello.open #ao-f-trello--floors')`, 'the row has opened by itself, with its Floors list', 15000);
await lineIs(a, 'trello', 'Choose a floor');
eq([await tone(a, 'trello'), await bodyParts(a, 'trello'), await floorLabels(a, 'trello'), await a.evalJs(`document.querySelector('#ao-trello').contains(document.activeElement)`), (await rowOf('trello')).floors],
  ['warn', ['What it does', 'Floors', 'Key', 'Secret', 'end'], [['All floors', false], ['first-floor', false]], false, []],
  'the row reads "Choose a floor", in caution, in place of "0 floors"; it has opened by itself, with the Floors list (one floor on the board, and the add-on on none) and nothing ticked; no field of the row has taken the focus, and it was put on the new floor by nobody');
await a.evalJs(`document.querySelector('#ao-trello').scrollIntoView({ block: 'center' })`);
await both(a, 'needs-floor-open-row', '#ao-trello');
// On the app's tab a row in need takes the focus to its field: this one has none to take it to.
await tab.front();
await tab.goto(`${base}/?settings=1&section=addons`);
await until(tab, `!!document.querySelector('#ao-trello.open #ao-f-trello--floors')`, 'the row opens by itself on the tab', 15000);
await sleep(500);
eq([await line(tab, 'trello'), await tab.evalJs(`document.activeElement === document.body || document.activeElement === null`), await floorLabels(tab, 'trello')], ['Choose a floor', true, [['All floors', false], ['first-floor', false]]],
  'on the app\'s tab too it opens by itself, and the focus goes nowhere though the row has fields');
await both(tab, 'tab-needs-floor-open-row', '#set-page');
await a.front();
// Every other state's line comes first, Off included.
await pressed(a, '#ao-sw-trello');
await until(a, `document.querySelector('#ao-trello').dataset.state === 'off'`, 'switched off');
eq([await line(a, 'trello'), (await rowOf('trello')).needs_floor ?? null, await has(a, '#ao-f-trello--floors')], ['', null, true], 'Off says nothing, as ever: "Choose a floor" is said only of one that is working (the list is still there to tick)');
await pressed(a, '#ao-sw-trello');
await lineIs(a, 'trello', 'Choose a floor', 25000);
await pressed(a, '#ao-fl-trello input[data-floor="first-floor"]');
await lineIs(a, 'trello', 'first-floor', 15000);
await waitFor(() => JSON.stringify(S.synced.trello?.floors) === JSON.stringify(['first-floor']), 'the computer is told the floor', 15000);
onNone = await rowOf('trello');
eq([(await sentBy(a)).at(-1), onNone.floors, onNone.needs_floor ?? null, await tone(a, 'trello'), await has(a, '#ao-f-trello--floors'), S.synced.trello.floors],
  [['set', { id: 'trello', floors: ['first-floor'] }], ['first-floor'], null, '', false, ['first-floor']],
  'the floor ticked: POST /api/addons/set carries it, the line becomes the floor\'s name, and the computer\'s next sync names that floor (its agents get the tools). With one floor and the add-on on it there is no Floors list');

console.log('\nits only floor is put away, and one other is left');
await makeFloor('second-floor');
const away1 = await api('/api/admin/channel/archive', { channel: 'first-floor' });
if (away1.status !== 200) throw new Error(`the floor was not put away: ${JSON.stringify(away1.body)}`);
await waitFor(async () => (await rowOf('trello')).needs_floor === true, 'the board says the add-on needs a floor again');
await a.evalJs(`document.getElementById('refresh-now').click()`);
await lineIs(a, 'trello', 'Choose a floor', 25000);
await until(a, `!!document.querySelector('#ao-f-trello--floors') && document.querySelectorAll('#ao-fl-trello label').length === 2`, 'the Floors list is drawn for the floor that is left', 15000);
eq([await tone(a, 'trello'), await floorLabels(a, 'trello')], ['warn', [['All floors', false], ['second-floor', false]]], 'the same row and the same list: "Choose a floor", and the one floor a person can choose, not ticked');
await closeSettings(a);
await openSettings(a);
await until(a, `!!document.querySelector('#ao-trello.open')`, 'and it opens by itself again', 15000);
ok(true, 'and at the next opening of Settings the row opens by itself again');
await pressed(a, '#ao-fl-trello input[data-floor="second-floor"]');
await waitFor(async () => (await rowOf('trello')).floors.includes('second-floor') && (await rowOf('trello')).needs_floor === undefined, 'the board has it on the floor that was ticked');
await until(a, `document.querySelector('#ao-ln-trello')?.textContent !== 'Choose a floor'`, 'the row no longer asks for a floor', 15000);
ok(true, 'ticked onto the floor that is left, it no longer asks for one');
eq([(await rowOf('trello')).floors.slice().sort(), await line(a, 'trello')], [['first-floor', 'second-floor'], 'second-floor'], 'the board still has it on the floor that was put away, and the row counts only what a person can see ticked: the one floor\'s name, not "2 floors" (designer, 19479)');
await api('/api/admin/channel/unarchive', { channel: 'first-floor' });
await a.evalJs(`document.getElementById('refresh-now').click()`);
await lineIs(a, 'trello', '2 floors', 25000);
eq(await floorLabels(a, 'trello'), [['All floors', false], ['first-floor', true], ['second-floor', true]], 'that floor back, the add-on is on it again: the other tick had not dropped it');
await api('/api/admin/channel/archive', { channel: 'first-floor' });
await a.evalJs(`document.getElementById('refresh-now').click()`);
await lineIs(a, 'trello', 'second-floor', 25000);

console.log('\na window whose view works on one floor, with none: a cover');
await addFile('floor-notes', { floors: [] });
await addFile('folder-viewer');
// A view for the whole board whose add-on also gives agents tools: on no
// floor the board asks a floor of it (the row's "Choose a floor"), and its
// window is still the whole board's, so it is not covered.
GIVE['board-tools'] = { manifest: { manifest_version: 1, id: 'board-tools', name: 'Board tools', version: '0.1.0', description: 'A board\'s window, and tools.', author: { name: 'APPideas' },
  server: { type: 'node', entry_point: 'connector.js', tools: ['list_cards'] }, view: { entry_point: 'view.html', scope: 'board' } }, view: QUIET_VIEW };
await addFile('board-tools', { floors: [] });
await waitFor(async () => (await rowOf('floor-notes')).needs_floor === true && (await rowOf('folder-viewer')).state.code === 'ok', 'the board says the floor\'s view needs a floor');
const nf = await hooked({ base: `${base}/addon?id=floor-notes` });
await coverIs(nf, "Floor notes isn't on a floor.");
await nf.evalJs(`window.__appAsked = []; window.open = (...x) => { window.__appAsked.push(x); return null; }; 'ok'`);
eq([await cover(nf), await nf.evalJs(`document.querySelector('#vw-frame')?.classList.contains('under') ?? true`)], [["Floor notes isn't on a floor.", 'Open Settings'], true], 'a view that works on one floor, its add-on on none: the cover "Floor notes isn\'t on a floor." with Open Settings, and the view is not shown');
await both(nf, 'window-cover-no-floor');
await nf.press('#vw-act');
eq(await J(nf, 'window.__appAsked'), [['./?settings=addons&addon=floor-notes', '_blank']], 'its Open Settings names the add-on, as the other covers\' does');
const given = await api('/api/addons/set', { id: 'floor-notes', floors: ['second-floor'] });
if (given.status !== 200) throw new Error(`the view's add-on was not given a floor: ${JSON.stringify(given.body)}`);
// The cover goes before the view's frame is made (one fetch between them):
// a sample in that gap found no frame and threw, which read as "not in 20 s"
// (QA's 0.20.2 pages, once). No frame yet is simply not shown yet.
await until(nf, `!document.querySelector('#vw-cover') && document.querySelector('#vw-frame')?.classList.contains('under') === false`, 'given a floor, the cover lifts by itself', 20000);
ok(true, 'given a floor in Settings, the cover lifts by itself and the view is shown');
await nf.close();
const bw = await hooked({ base: `${base}/addon?id=folder-viewer` });
await until(bw, `!!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'a board\'s view is shown', 20000);
eq([await has(bw, '#vw-cover'), (await rowOf('folder-viewer')).floors, (await rowOf('folder-viewer')).needs_floor ?? null], [false, [], null], 'a view for the whole board, on no floor: not covered, and the board asks no floor of it');
await bw.close();
await waitFor(async () => (await rowOf('board-tools')).needs_floor === true && (await rowOf('board-tools')).state.code === 'ok', 'the board asks a floor of the board\'s view that has tools');
const bt = await hooked({ base: `${base}/addon?id=board-tools` });
await until(bt, `!!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'a board\'s view whose add-on needs a floor is shown', 20000);
await sleep(1500);
eq([await has(bt, '#vw-cover'), await bt.evalJs(`document.querySelector('#vw-frame').classList.contains('under')`), (await rowOf('board-tools')).needs_floor ?? null], [false, false, true],
  'a view for the whole board whose add-on has tools and is on no floor: the board asks a floor of it, and its window is not covered (the cover is for a view that works on one floor)');
await bt.close();
await a.front();
await closeSettings(a);

const noise = [...a.console(), ...f.console(), ...tab.console()].filter((l) => !/favicon|ERR_CONNECTION|Failed to load resource/.test(l));
eq(noise, [], 'no console warnings or errors on the board, the floor or the settings page');
giveA.close();
for (const p of [a, f, tab, w]) await p.close().catch(() => {});
}

/* =====================================================================
 * The screen: the public list, and when it is read
 * ===================================================================== */

if (PART('screen')) {
  console.log('\nthe app\'s tab with none added: the list is there, with no press');
  const h = await fresh();
  const t = await openTab(8);
  eq(await J(t, `[document.querySelector('#ao-h').textContent, !!document.querySelector('#ao-more-h'), !!document.querySelector('#set-addons .bld-total'), document.querySelectorAll('#set-addons [data-ao="add"], #ao-add').length, document.getElementById('dlg').open]`), ['Add-ons', false, false, 0, false],
    'with none added the list stands right under "Add-ons": no second heading, no total, no + and no dialog');
  eq(await J(t, `[...document.querySelectorAll('#al-rows .ac-nm')].map((n) => n.textContent)`), namesOf(EIGHT), 'its cards are in the order of their names');
  eq(await J(t, `(() => { const r = document.querySelector('#al-row-jira'); return [r.querySelector('.ac-by').textContent, r.querySelector('.ac-sum').textContent, r.querySelector('.ac-ct').textContent.trim(), !!r.querySelector('.ao-ic.big img[src^="data:image/svg+xml"]'), document.querySelector('#al-row-pager .ao-ic.big').textContent, /0\\.4\\.0|atlassian/.test(r.textContent)]; })()`),
    ['by Dana Reyes', 'Find, file and move Jira issues from your floors.', 'Add', true, 'P', false], 'a card is its icon (an <img>; with none, the first letter), its name, "by <author>", its summary and Add, with no version and no site');
  eq(await J(t, `(() => { const d = document.querySelector('#al-det-calendar'); return [d.tagName, d.textContent, d.target, d.getAttribute('href'), d.rel]; })()`), ['A', 'Details', '_blank', `${LIST_PAGE}/calendar`, 'noopener noreferrer'],
    '"Details" is a link to the add-on\'s own page in the public repository, for the person\'s browser');
  ok(await inText(t, '#al-row-jira .ac-sum'), 'the summary is in the text\'s ink: it is what a person chooses by');
  eq([await words(t, '#al-row-future .ac-ct'), await J(t, `[...document.querySelectorAll('#al-needs-future > *')].map((e) => [e.tagName, e.textContent])`)], ['', [['SPAN', 'Needs Orchestratinator 9.1'], ['BUTTON', 'Check for updates']]],
    'one that needs a newer Orchestratinator has nothing at its right, and "Needs Orchestratinator 9.1" with Check for updates under its summary');
  eq(await J(t, `(() => { const g = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), getComputedStyle(document.querySelector(s)).borderTopLeftRadius]; }; const i = document.querySelector('#al-row-calendar .ao-ic img').getBoundingClientRect(); const c = document.querySelector('#al-row-calendar'); return [g('#al-row-calendar .ao-ic'), [Math.round(i.width), Math.round(i.height)], getComputedStyle(c).borderTopLeftRadius, getComputedStyle(c).overflow]; })()`), [[64, 64, '14px'], [64, 64], '12px', 'hidden'],
    'the icon fills a tile of 64, whose corners cut it, and nothing is drawn past the card\'s own');
  eq([await cols(t), await feet(t)], [2, true], 'at the app\'s 920 there are two columns, and in each grid row the feet line up, though one description is one line and another five');
  eq(await J(t, `(() => { const c = document.querySelector('#al-row-linear'); const n = c.querySelector('.ac-nm'); const s = c.querySelector('.ac-sum'); const b = c.querySelector('.ac-by'); return [n.title, n.scrollHeight <= n.clientHeight + 1, s.scrollHeight <= s.clientHeight + 1, b.scrollWidth <= c.clientWidth]; })()`), [LISTED.linear.name, true, true, true],
    'a name of 40 characters stands whole in its two lines (and is the name\'s title), and a description of 160 is not cut');
  eq(await J(t, `(() => { const b = document.querySelector('#ao-box'); const r = document.querySelector('#al-rows').getBoundingClientRect(); const cs = getComputedStyle(b); return [b.querySelector('span').textContent, [...b.querySelectorAll('button')].map((x) => x.textContent), cs.borderTopStyle, cs.borderTopLeftRadius, b.getBoundingClientRect().top >= r.bottom, b.closest('#set-addons') !== null]; })()`),
    ["Drop an add-on's zip or folder here", ['Choose zip…', 'Choose folder…'], 'dashed', '10px', true, true], 'the box for a zip or a folder is at the foot: its words, "Choose zip…" and "Choose folder…"');
  eq(await J(t, `[document.querySelector('#al-q') !== null, getComputedStyle(document.querySelector('#al-rows')).overflowY]`), [false, 'visible'], 'with eight entries there is no search, and in the app nothing scrolls by itself');
  await t.evalJs(`window.__realOpen = window.open; window.__appAsked = []; window.open = (...x) => { window.__appAsked.push(x); return null; }; 'ok'`);
  await pressed(t, '#al-needs-future button');
  eq(await J(t, 'window.__appAsked'), [['/?settings=general&check=1', '_blank']], 'in the app, Check for updates on a card asks the app for its own check (settings=general&check=1) and nothing else');
  await t.evalJs(`window.open = window.__realOpen; 'ok'`);
  eq(await tabBox(t), TAB_BOX, 'the section stands 2 px under the tab\'s top with its edges at 28');
  const head0 = await headAt(t);
  await both(t, 'tab-none-added', '#set-page');

  console.log('\nadded ones, and the list without them');
  await addFile('folder-viewer');
  await addListed('jira', { floors: ['site-rebuild', 'docs-site'], settings: { site: 'northwind.atlassian.net', token: TOKEN } });
  await reload(t, 7);
  eq([await words(t, '#ao-have-h'), await has(t, '#ao-h'), await moreHead(t), await listRows(t), await J(t, `[...document.querySelectorAll('#ao-list > .ao')].map((r) => r.id)`)], ['Installed 2', false, ['More add-ons', '2'], EIGHT.filter((x) => x !== 'jira').sort((x, y) => LISTED[x].name.localeCompare(LISTED[y].name)), ['ao-folder-viewer', 'ao-jira']],
    'with two added they are the cards at the top, under "Installed" with the total; the list is under "More add-ons" and holds only what is not added, and "Added" is said nowhere');
  ok(!/\bAdded\b|\bUpdate\b/.test(await text(t, '#ao-more')), 'neither "Added" nor "Update" is in the list');
  eq(await J(t, `(() => { const l = document.querySelector('#ao-list').getBoundingClientRect(); const b = document.querySelector('#al-rows').getBoundingClientRect(); const x = document.querySelector('#ao-box').getBoundingClientRect(); return [Math.round(document.querySelector('#ao-more .am-h').getBoundingClientRect().top - l.bottom), Math.round(b.top - document.querySelector('#ao-more .am-h').getBoundingClientRect().bottom), Math.round(x.top - b.bottom)]; })()`), [28, 10, 20], 'the second heading is 28 px under the cards and 10 px over the next ones, and the box 20 px under those');
  eq(await headAt(t), head0, 'and the tab\'s own heading stands where it stood with none');
  await both(t, 'tab-two-added', '#set-page');
  LS.index = listIndex(['jira']);
  await relist();
  await reload(t);
  await until(t, `window.__answers.some((x) => /addons\\/list/.test(x))`, 'the list is read');
  await sleep(500);
  eq(await J(t, `[!!document.querySelector('#ao-more-h, #al-state, #al-rows'), document.querySelector('#ao-more').textContent.trim(), [...document.querySelectorAll('#ao-list > .ao')].length, !!document.querySelector('#ao-box')]`), [false, '', 2, true],
    'with everything in the list added there is no second heading and no line: the cards, then the box');
  await both(t, 'tab-everything-added', '#set-page');
  LS.index = listIndex([]);
  await relist();
  for (const id of ['jira', 'folder-viewer']) await api('/api/addons/remove', { id });
  await reload(t);
  await until(t, `!!document.querySelector('#al-state[data-state="empty"]')`, 'the empty list');
  eq([await listState(t), await seen(t, '#ao-box')], [['empty', 'The list is empty.', null, false], true], 'a list with nothing in it, and none added: "The list is empty.", and the box is there');
  await both(t, 'tab-list-empty', '#set-page');

  console.log('\nthe list\'s own states, with one added');
  await addFile('folder-viewer');
  LS.index = listIndex(EIGHT);
  await relist();
  for (const [status, code, state, line1, name] of [[502, 'list_unreachable', 'unreachable', "Can't reach the list.", 'unreachable'], [502, 'list_invalid', 'invalid', "Can't read the list.", 'unreadable']]) {
    const s0 = await t.beforeLoad(`window.__stub = { rx: ${LIST_RX}, status: ${status}, body: ${JSON.stringify(JSON.stringify({ list: null, code }))} }`);
    await reload(t);
    await t.cmd('Page.removeScriptToEvaluateOnNewDocument', { identifier: s0 });
    await until(t, `!!document.querySelector('#al-state[data-state="${state}"]')`, `the list's state ${state}`);
    eq([await listState(t), await seen(t, '#ao-folder-viewer'), await J(t, `[...document.querySelectorAll('#ao-box button')].map((b) => b.disabled)`)], [[state, line1, 'Try again', false], true, [false, false]],
      `"${line1}" with Try again in the rows' place; the added row and the box work beside it (the answer given by the check)`);
    await both(t, `tab-list-${name}`, '#set-page');
    await pressed(t, '#al-again');
    await rowsAre(t, 8, 'Try again reads the list');
  }
  ok(true, 'Try again reads it again, and the rows are drawn');
  await t.close();

  console.log('\nmore than eight: the search');
  await fresh({ list: NINE });
  const b = await openBrowser(9);
  eq(await J(b, `(() => { const q = document.querySelector('#al-q'); const cs = getComputedStyle(q, '::placeholder'); const p = document.createElement('span'); p.style.color = 'var(--needs-muted)'; q.parentElement.append(p); const want = getComputedStyle(p).color; p.remove(); return [q.placeholder, q.getAttribute('aria-label'), q.value, cs.color === want, document.activeElement !== q]; })()`), ['search…', 'Search add-ons', '', true, true],
    'with nine there is a search: "search…" in the ink of "Optional", named "Search add-ons", and it has not taken the focus');
  eq([await cols(b), await J(b, `(() => { const g = document.querySelector('#al-rows'); return [getComputedStyle(g).overflowY, getComputedStyle(g).maxHeight, g.scrollHeight <= g.clientHeight]; })()`)], [2, ['visible', 'none', true]], 'in the browser\'s Settings too there are two columns, and nothing scrolls inside itself');
  eq(await J(b, `(() => { const q = document.querySelector('#al-q').getBoundingClientRect(); const h = document.querySelector('#ao-h').getBoundingClientRect(); const g = document.querySelector('#al-rows').getBoundingClientRect(); return [q.top < h.bottom && q.bottom > h.top, Math.round(g.right - q.right), Math.round(q.width)]; })()`), [true, 0, 280], 'it stands on the heading\'s line, at the right, 280 wide');
  await both(b, 'browser-nine', null);
  await b.press('#al-q');
  await b.type('dana');
  await until(b, `document.querySelectorAll('#al-rows .al-row').length === 3`, 'the rows by that author');
  const byDana = await listRows(b);
  await redraws(b);
  eq([byDana, await value(b, '#al-q'), await focusOn(b), await listRows(b)], [['calendar', 'jira', 'pager'], 'dana', 'al-q', ['calendar', 'jira', 'pager']], 'it matches an author, and through the page\'s redraws the words, the focus and the rows are kept');
  const find = async (q) => { await b.evalJs(`document.querySelector('#al-q').select()`); await b.type(q); await settle(b); return listRows(b); };
  eq([await find('STANDUP'), await find('release notes')], [['timer'], ['changelog']], 'and a name, whatever its capitals, and a summary');
  await find('zzz');
  await until(b, `!!document.querySelector('#al-state[data-state="nomatch"]')`, 'nothing matches');
  eq([await listState(b), await value(b, '#al-q')], [['nomatch', 'Nothing matches.', null, false], 'zzz'], 'no match: "Nothing matches.", with the search still there');
  await both(b, 'browser-search-no-match', null);
  await find('jira');
  await pressed(b, '#al-get-jira');
  await setupOpen(b, 'jira');
  await find('');
  eq((await listRows(b)).length, 9, 'an emptied search brings every card back, and the open setup among them');
  await until(b, `document.getElementById('settings-dlg').open`, 'Settings is open');
  await b.evalJs(`document.querySelector('#al-row-jira').scrollIntoView({ block: 'center' })`);
  await both(b, 'browser-nine-setup-open', null);
  await pressed(b, '#as-cancel');
  await setupGone(b);
  await b.resize(460, 900);
  await settle(b);
  eq([await cols(b), await J(b, `(() => { const q = document.querySelector('#al-q').getBoundingClientRect(); const h = document.querySelector('#ao-h').getBoundingClientRect(); const g = document.querySelector('#al-rows').getBoundingClientRect(); return [q.top >= h.bottom, Math.round(q.width - g.width)]; })()`)], [1, [true, 0]], 'in a narrow window there is one column, and the search has the whole width under the heading');
  await b.evalJs(`document.querySelector('#set-addons').scrollIntoView({ block: 'start' })`);
  await both(b, 'browser-narrow', null);
  await b.close();

  console.log('\nwhen the list is read: only when it is looked at');
  await fresh();
  const s = await hooked({ base, view: 'board' });
  await until(s, `!!document.querySelector('.channel, main .empty')`, 'the board view draws');
  await s.resize(1280, 420);
  await openSettings(s);
  await until(s, `!!document.querySelector('#ao-more')`, 'the section is drawn below what is in sight');
  await sleep(2500);
  ok(await s.evalJs(`document.querySelector('#ao-more').getBoundingClientRect().top > document.getElementById('settings-dlg').getBoundingClientRect().bottom`), '(the section is under the dialog\'s lower edge)');
  eq(await asked(s, LIST_RX), 0, 'Settings opened for something else, the section unfolded and out of sight: the list is not asked for (2.5 s)');
  await s.evalJs(`document.querySelector('#ao-more').scrollIntoView({ block: 'center' })`);
  await rowsAre(s, 8, 'scrolled into sight, the list is read');
  await s.evalJs(`document.querySelector('#set-auto').scrollIntoView(); 'ok'`);
  await sleep(300);
  await s.evalJs(`document.querySelector('#ao-more').scrollIntoView({ block: 'center' })`);
  await sleep(2500);
  eq(await asked(s, LIST_RX), 1, 'scrolled into sight it is read, once: not again when it is scrolled away and back, nor on a clock');
  await pressed(s, '#ao-fold');
  await until(s, `document.querySelector('#set-ao-body').hidden`, 'folded');
  await closeSettings(s);
  await openSettings(s);
  await s.evalJs(`document.querySelector('#set-addons').scrollIntoView({ block: 'center' })`);
  await sleep(2000);
  eq([await asked(s, LIST_RX), await s.evalJs(`document.querySelector('#ao-fold').title`), await seen(s, '#ao-box')], [1, 'Show the add-ons', false], 'folded by the person it stays folded at the next opening, and in sight but folded it is not read');
  await s.resize(1280, 900);
  await both(s, 'browser-folded', null);
  await pressed(s, '#ao-fold');
  await s.evalJs(`document.querySelector('#ao-more').scrollIntoView({ block: 'center' })`);
  await until(s, `window.__asked.filter((a) => ${LIST_RX}.test(a)).length === 2`, 'unfolded, it is read');
  ok(true, 'unfolded, it is read');
  // The app loads the tab's page ahead, hidden: a page behind another is hidden as Chrome itself does it.
  const ahead = await hooked({ base: `${base}/?settings=1&section=addons` }, APP_UA);
  await ahead.resize(920, 900);
  await s.front();
  await until(ahead, `document.visibilityState === 'hidden'`, 'the tab\'s page is behind another');
  await ahead.goto(`${base}/?settings=1&section=addons`);
  await until(ahead, `!!document.querySelector('#ao-more')`, 'the hidden page has drawn the section', 20000);
  await sleep(3000);
  eq([await ahead.evalJs('document.visibilityState'), await asked(ahead, LIST_RX), await asked(ahead, HELD_RX)], ['hidden', 0, 1], 'the app\'s page loaded ahead and hidden does not ask for the list to be read: it asks once for the copy the board has (3 s)');
  eq((await listRows(ahead)).length, 8, 'and that is drawn before the page is seen: its eight cards are in the document');
  const drawn = await ahead.evalJs('window.__asked.length');
  await sleep(6000);
  eq(await J(ahead, `window.__asked.slice(${drawn})`), [], 'and drawn once, it asks the board for nothing at all while it is hidden (6 s)');
  const watch = (p) => p.evalJs(`window.__high = []; { const s = document.querySelector('#set-page'); const note = () => { const r = Math.round(s.getBoundingClientRect().height); if (window.__high.at(-1) !== r) window.__high.push(r); }; note(); new ResizeObserver(note).observe(s); new MutationObserver(note).observe(s, { childList: true, subtree: true, attributes: true }); } 'ok'`);
  await watch(ahead);
  await ahead.front();
  await until(ahead, `window.__asked.filter((a) => ${LIST_RX}.test(a)).length === 1`, 'shown, it reads the list');
  await sleep(1500);
  const high = await J(ahead, 'window.__high');
  eq([await asked(ahead, LIST_RX), (await listRows(ahead)).length, high.length, high[0] > 600], [1, 8, 1, true], `and when the tab is shown it reads the list, once, and the page's height does not change (${high.join(', ')} px)`);
  // A board that has read no list since it let its copy go.
  await relist();
  await s.front();
  await until(ahead, `document.visibilityState === 'hidden'`, 'behind another again');
  await ahead.goto(`${base}/?settings=1&section=addons`);
  await until(ahead, `!!document.querySelector('#ao-more')`, 'the hidden page has drawn the section', 20000);
  const reads = LS.hits.length;
  await sleep(2500);
  eq([await asked(ahead, HELD_RX), await asked(ahead, LIST_RX), LS.hits.length - reads, (await listRows(ahead)).length, await J(ahead, `document.querySelector('#al-state').dataset.state`)], [1, 0, 0, 0, 'reading'], 'with no copy on the board nothing is drawn of it, and nobody asked the list');
  await ahead.front();
  await rowsAre(ahead, 8, 'shown, it reads the list');
  eq([await asked(ahead, LIST_RX), LS.hits.length - reads], [1, 1], 'and shown, it is read as ever, once');
  await ahead.close();
  await s.close();

  console.log('\nno computer that can take one: the list is there to read');
  h.away = true;
  await waitFor(() => h.quiet, 'the stand-in host has stopped asking');
  await sleep(400);
  db.prepare(`UPDATE hosts SET last_seen = datetime('now', '-10 minutes') WHERE host_id = 'studio'`).run();
  await waitFor(async () => (await api('/api/addons')).body.can_add.length === 0, 'the board has no computer to add on');
  const n = await openTab(8);
  // Found by its words, not its place: a computer another part of this check made has a line of its own here.
  const lineOf = (name) => `[...document.querySelectorAll('.al-line[id^="al-cannot-"]')].find((l) => l.textContent.includes(${JSON.stringify(name)}))`;
  await until(n, `${lineOf('Studio Mac')}?.textContent === 'Waiting for Studio Mac'`, 'why nothing can be added');
  const at = await J(n, `${lineOf('Studio Mac')}.id`);
  eq([await J(n, `[...document.querySelectorAll('#al-rows .ac-ct')].map((r) => r.textContent.trim()).join('')`), await J(n, `document.getElementById('${at}').getBoundingClientRect().bottom <= document.querySelector('#al-rows').getBoundingClientRect().top`), await inText(n, `#${at}`), await has(n, '#al-det-jira')], ['', true, true, true],
    'its one computer away: "Waiting for Studio Mac" over the rows, in the text\'s ink; the rows are there to read and have nothing at the right');
  await both(n, 'tab-computer-away', '#set-page');
  h.addons = 0; h.last = 0; h.away = false;
  await until(n, `${lineOf('Studio Mac')}?.querySelector('span')?.textContent === 'Studio Mac needs an update.'`, 'back as a computer from before add-ons', 20000);
  if (CONTAINER) {
    await waitFor(async () => (await api('/api/state')).body?.update?.host?.name === 'Studio Mac', 'the board names Studio Mac as the computer its own update reaches');
    const nb = await openBrowser(8);
    await until(nb, `!!${lineOf('Studio Mac')}?.querySelector('[id^="al-cannot-upd-"]')`, 'the line has Check for updates', 20000);
    await both(nb, 'browser-computer-old', null);
    eq([await text(nb, `#${await J(nb, `${lineOf('Studio Mac')}.id`)}`), await text(n, `#${await J(n, `${lineOf('Studio Mac')}.id`)}`)], ['Studio Mac needs an update. Check for updates', 'Studio Mac needs an update.'],
      'back as one from before add-ons, by itself: "Studio Mac needs an update.", with Check for updates only where that check would update that computer: in the browser of the board it runs beside, and not in an app that is not its own');
    await nb.close();
    await n.front();
  }
  await both(n, 'tab-computer-old', '#set-page');
  h.addons = 1; h.last = 0;
  await until(n, `!document.querySelector('#al-cannot-0') && document.querySelector('#al-get-jira')?.textContent === 'Add'`, 'the line goes and Add appears', 25000);
  ok(true, 'and when it can, the line goes and Add appears by itself');
  await n.close();
}

/* =====================================================================
 * The cards: what an opened one does to the others, the headings, the
 * last link, what is featured, and the longest names
 * ===================================================================== */

if (PART('cards')) {
  const h = await fresh();
  const rail = (page, id) => J(page, `(() => { const p = document.createElement('span'); p.style.color = 'var(--accent)'; document.body.append(p); const want = getComputedStyle(p).color; p.remove(); const b = document.querySelector('#ao-press-${id}'); return [b.getAttribute('aria-expanded'), getComputedStyle(b).borderTopColor === want, getComputedStyle(document.querySelector('#ao-${id}')).borderTopColor === want]; })()`);

  console.log('\nSettings on an installed card opens it and closes it');
  await addListed('jira', { floors: ['site-rebuild'], settings: { site: 'northwind.atlassian.net', token: TOKEN } });
  await addListed('pager', { floors: ['site-rebuild', 'docs-site'] });
  await addFile('trello', { floors: ['site-rebuild'] });
  await addListed('calendar', {});
  const t = await openTab(5);
  eq([await J(t, `document.querySelectorAll('#ao-list .ao.open').length`), await rail(t, 'jira'), await cols(t, '#ao-list'), await feet(t, '#ao-list')], [0, ['false', false, false], 2, true], 'four installed and well: none is open, and they stand in two columns with their feet in line');
  eq(await J(t, `[...document.querySelectorAll('#ao-ln-pager, #ao-ct-pager button, #ao-ct-pager input')].map((e) => e.textContent || e.getAttribute('role'))`), ['2 floors', 'Settings', 'switch'], 'a card\'s foot: its line at the left, then Settings and the switch');
  eq(await J(t, `[!!document.querySelector('#ao-pager .ac-sum'), document.querySelector('#ao-pager .ac-by').textContent]`), [false, 'by Dana Reyes'], 'an installed card has no description: who installed it knows what it is');
  await pressed(t, '#ao-press-jira');
  await until(t, `!!document.querySelector('#ao-body-jira')`, 'opened');
  // Off the button: under the pointer every button has that colour.
  await t.hover('#ao-pager .ac-nm');
  await new Promise((r) => setTimeout(r, 400));
  eq(await rail(t, 'jira'), ['true', true, true], 'pressed, its card and its Settings button take the accent colour, and the button says it is expanded');
  eq(await J(t, COLUMNS('#ao-jira')), [2, 0, 50], 'its two columns are 50 apart, and at 920 the right one starts where the text of a card in the right column does');
  eq(await J(t, YES('#ao-f-jira-verbose')), YES_IS, 'its yes or no is one line, as a floor is: the box and its label at its right in the text\'s ink');
  await both(t, 'tab-installed-open', '#set-page');
  // The last of the four stands in the second row, under the opened Jira: opened, Jira closes over it and everything under moves up.
  const low = await t.evalJs(`[...document.querySelectorAll('#ao-list > .ao')].map((r) => r.dataset.aoRow).filter((x) => x !== 'jira').at(-1)`);
  await t.resize(920, 600);
  await t.evalJs(`document.querySelector('#ao-${low}').scrollIntoView({ block: 'start' })`);
  await settle(t);
  const yOf = (id) => t.evalJs(`Math.round(document.querySelector('${id}').getBoundingClientRect().top)`);
  const topDoc = () => t.evalJs(`Math.round(document.querySelector('#ao-${low}').getBoundingClientRect().top + scrollY)`);
  // Chrome holds the scroll still by itself; WebKit (Safari) does not, and there it is the page that must.
  await t.evalJs(`document.documentElement.style.overflowAnchor = 'none'`);
  const [y0, d0] = [await yOf(`#ao-${low}`), await topDoc()];
  await t.press(`#ao-press-${low}`);
  await until(t, `!!document.querySelector('#ao-body-${low}') && !document.querySelector('#ao-body-jira')`, 'the other one opens and the first closes');
  await settle(t);
  const [y1, d1] = [await yOf(`#ao-${low}`), await topDoc()];
  eq([Math.abs(y1 - y0) <= 1, d0 - d1 > 100], [true, true], `the card that was pressed keeps its height on the screen though the one over it closed, in a browser that does not see to it itself (it moved ${d0 - d1} px in the page)`);
  await t.evalJs(`document.documentElement.style.overflowAnchor = ''`);
  await t.press(`#ao-press-${low}`);
  await until(t, `!document.querySelector('#ao-list .ao.open')`, 'closed');
  eq([(await rail(t, low)).filter((x, i) => i !== 1), await focusOn(t)], [['false', false], `ao-press-${low}`], 'pressed again it closes, with the focus where it was');

  await t.resize(920, 900);

  console.log('\nthe app\'s window with a scroll bar, and narrower');
  const at = [];
  for (const w of [905, 900, 700, 600]) { await t.resize(w, 900); await settle(t); await settle(t); at.push([w, await cols(t, '#ao-list')]); }
  await t.resize(920, 500); await settle(t);
  const short = await t.evalJs(`Math.round(document.querySelector('#set-addons').getBoundingClientRect().height)`);
  await t.resize(920, 900); await settle(t);
  eq([at, await t.evalJs(`Math.round(document.querySelector('#set-addons').getBoundingClientRect().height)`) === short], [[[905, 2], [900, 2], [700, 1], [600, 1]], true], 'two columns still with a scroll bar\'s 15 px gone (905) and at 900, one at 700 and at 600; and the section is as high in a low window as in a tall one');

  console.log('\nthe headings in a browser');
  const b = await openBrowser(5);
  eq(await J(b, `[...document.querySelectorAll('#set-addons .set-h')].map((x) => x.textContent.trim())`), ['Add-ons', 'Installed 4', 'More add-ons'], 'under the section\'s own heading "Installed", with the total, and "More add-ons"');
  eq(await J(b, `(() => { const p = document.createElement('span'); document.body.append(p); const c = (v) => { p.style.color = v; return getComputedStyle(p).color; }; const out = ['#ao-h', '#ao-have-h', '#ao-more-h'].map((s) => getComputedStyle(document.querySelector(s)).color); const r = [out[0] !== c('var(--needs-muted)'), out[1] === c('var(--needs-muted)'), out[2] === c('var(--needs-muted)')]; p.remove(); return r; })()`), [true, true, true], 'the two under it quieter than it');
  await both(b, 'browser-four-installed', null);
  eq(await learn(b), LEARN, 'and "Learn more" ends the section');
  await b.evalJs(`document.querySelector('#ao-learn').scrollIntoView({ block: 'center' })`);
  await both(b, 'browser-learn-more', null);
  await pressed(b, '#ao-press-jira');
  await until(b, `!!document.querySelector('#ao-body-jira')`, 'opened in the browser');
  await settle(b);
  eq([await b.evalJs(`document.querySelector('#settings-dlg').offsetWidth`), await J(b, COLUMNS('#ao-jira'))], [740, [2, 0, 50]], 'and at the browser\'s 740 the same');
  await both(b, 'browser-installed-open', '#ao-jira');
  await pressed(b, '#ao-press-jira');
  await until(b, `!document.querySelector('#ao-body-jira')`, 'closed');
  await pressed(b, '#ao-fold');
  await until(b, `document.querySelector('#set-ao-body').hidden`, 'folded');
  eq([await J(b, `[...document.querySelectorAll('#set-addons .set-h')].filter((x) => x.getClientRects().length).map((x) => x.textContent.trim())`), await learn(b)], [['Add-ons 4'], null], 'folded it is "Add-ons" with the total, and "Learn more" goes with the fold');
  await pressed(b, '#ao-fold');

  console.log('\nin a browser as wide as a phone\'s');
  await b.resize(460, 900);
  await settle(b); await settle(b);
  await h.says('pager', { code: 'not_answering', said: 'Error: exit 1' });
  await lineIs(b, 'pager', "Isn't answering", 20000);
  eq([await cols(b, '#ao-list'), await J(b, `[...document.querySelectorAll('#ao-list .ac')].every((c) => { const r = c.getBoundingClientRect(); return [...c.querySelectorAll('.ac-ft *')].every((e) => { const x = e.getBoundingClientRect(); return x.left >= r.left && x.right <= r.right; }); })`), await J(b, `(() => { const l = document.querySelector('#ao-ln-pager'); return l.scrollWidth <= l.clientWidth + 1; })()`)], [1, true, true], 'one column, every control inside its card, and no line in a foot cut');
  await b.evalJs(`document.querySelector('#set-addons').scrollIntoView({ block: 'start' })`);
  await both(b, 'browser-narrow-installed', null);
  await h.says('pager', null);
  await b.close();
  await t.front();

  console.log('\n"Learn more", in every state');
  const states = [];
  eq(await learn(t), LEARN, 'at the foot, under the box, at the left edge of the cards: "Learn more", underlined, in the text\'s ink, to the public repository in the person\'s browser');
  for (const [name, status, code] of [['unreachable', 502, 'list_unreachable'], ['invalid', 502, 'list_invalid']]) {
    const s0 = await t.beforeLoad(`window.__stub = { rx: ${LIST_RX}, status: ${status}, body: ${JSON.stringify(JSON.stringify({ list: null, code }))} }`);
    await reload(t);
    await t.cmd('Page.removeScriptToEvaluateOnNewDocument', { identifier: s0 });
    await until(t, `!!document.querySelector('#al-state[data-state="${name}"]')`, name);
    states.push([name, await learn(t)]);
  }
  await reload(t, 5);
  await pressed(t, '#ao-press-jira');
  await until(t, `!!document.querySelector('#ao-body-jira')`, 'opened');
  states.push(['a card open', await learn(t)]);
  await pressed(t, '#ao-press-jira');
  const c = await choosers(t);
  await c.choose('#ao-zip', zipOnDisk('learn-trello', filesOf({ manifest: { ...GIVE.trello.manifest, id: 'trello-two', name: 'Trello two' } })));
  await setupOpen(t, 'trello-two');
  states.push(['a zip\'s setup in the box\'s place', await learn(t)]);
  await both(t, 'tab-zip-setup-learn-more', '#set-page');
  await pressed(t, '#as-cancel');
  await setupGone(t);
  await addFile('folder-viewer');
  await reload(t, 5);
  await pressed(t, '#ao-press-folder-viewer');
  await pressed(t, '#ao-again-folder-viewer');
  await until(t, `!!document.querySelector('#ao-body-folder-viewer #ao-box')`, 'Add again… is open');
  states.push(['"Add again…" open, the box at the foot away', await learn(t)]);
  await both(t, 'tab-add-again-learn-more', '#set-page');
  h.away = true;
  await waitFor(() => h.quiet, 'the stand-in host has stopped asking');
  await sleep(400);
  db.prepare(`UPDATE hosts SET last_seen = datetime('now', '-10 minutes') WHERE host_id = 'studio'`).run();
  await waitFor(async () => (await api('/api/addons')).body.can_add.length === 0, 'the board has no computer to add on');
  await reload(t, 5);
  states.push(['no computer that can take one', await learn(t)]);
  h.last = 0; h.away = false;
  eq(states, states.map(([n]) => [n, LEARN]), `and the same in each state: ${states.map(([n]) => n).join('; ')}`);
  await waitFor(async () => (await api('/api/addons')).body.can_add.length === 1, 'Studio Mac is back', 20000);

  console.log('\nfeatured');
  for (const x of (await api('/api/addons')).body.addons) await api('/api/addons/remove', { id: x.id });
  const featuring = async (ids) => { LS.index = listIndex(EIGHT); for (const e of LS.index.addons) e.featured = ids.includes(e.manifest.id); await relist(); };
  await featuring(['calendar', 'jira', 'timer']);
  await reload(t, 3);
  eq([await listRows(t), await J(t, `[document.querySelector('#al-q')?.placeholder ?? null, document.querySelector('#al-q')?.getAttribute('aria-label') ?? null]`), /featured/i.test(await t.evalJs('document.body.innerText'))], [['calendar', 'jira', 'timer'], ['search all add-ons…', 'Search add-ons'], false],
    'with some not featured the cards are the featured ones, and the search is there with three cards: "search all add-ons…"; "featured" is said nowhere');
  await both(t, 'tab-featured', '#set-page');
  await t.press('#al-q');
  await t.type('notes');
  await until(t, `document.querySelectorAll('#al-rows .al-row').length === 2`, 'the matches');
  await redraws(t);
  eq([await listRows(t), await value(t, '#al-q')], [['changelog', 'notes'], 'notes'], 'a search finds among all of them, featured or not');
  await both(t, 'tab-featured-search', '#set-page');
  await pressed(t, '#al-get-changelog');
  await setupOpen(t, 'changelog');
  await t.evalJs(`document.querySelector('#al-q').select()`);
  await t.press('#al-q');
  await t.evalJs(`document.querySelector('#al-q').select()`);
  await t.evalJs(`document.execCommand('delete')`);
  await until(t, `document.querySelector('#al-q').value === '' && document.querySelectorAll('#al-rows .al-row').length === 4`, 'emptied');
  eq(await listRows(t), ['calendar', 'changelog', 'jira', 'timer'], 'emptied, the featured ones are back, and with them the one whose setup is open');
  await pressed(t, '#as-cancel');
  await setupGone(t);
  await rowsAre(t, 3);
  ok(true, 'and its setup closed, only they');
  for (const id of ['calendar', 'timer']) await addListed(id, {});
  await addListed('jira', { floors: ['site-rebuild'], settings: { site: 'northwind.atlassian.net', token: TOKEN } });
  await reload(t);
  await until(t, `!!document.querySelector('#al-q')`, 'the search');
  await sleep(500);
  eq([await words(t, '#ao-more-h'), await J(t, `[!!document.querySelector('#al-rows'), !!document.querySelector('#al-state')]`), await words(t, '#ao-more')], ['More add-ons', [false, false], 'More add-ons'], 'every featured one installed and others there: the heading and the search, with no cards and no words');
  await both(t, 'tab-featured-all-installed', '#set-page');
  await featuring([]);
  await reload(t, 5);
  eq([(await listRows(t)).length, await has(t, '#al-q')], [5, false], 'none named, all of them are there, and no search with five');

  console.log('\nthe longest names');
  for (const id of ['jira', 'calendar', 'timer']) await api('/api/addons/remove', { id });
  const LONG = LISTED.linear.name;
  await addFile({ manifest: { ...LISTED.linear, id: 'long-name', ...WINDOW, user_config: { key: { type: 'string', title: 'Personal API access key', sensitive: true, required: true } } } }, { floors: ['site-rebuild'], settings: { key: TOKEN } });
  await addFile('folder-viewer');
  await reload(t, 8);
  await pressed(t, '#ao-press-long-name');
  await pressed(t, '#ao-rm-long-name');
  await until(t, `!!document.querySelector('#ao-ask-long-name')`, 'the question');
  eq(await J(t, `(() => { const q = document.querySelector('#ao-ask-long-name'); const n = document.querySelector('#ao-long-name .ac-nm'); const y = document.querySelector('#ao-rm-yes-long-name').getBoundingClientRect(); const e = document.querySelector('#ao-body-long-name').getBoundingClientRect(); return [q.textContent, q.scrollWidth <= q.clientWidth + 1 && q.scrollHeight <= q.clientHeight + 1, n.title, Math.round(e.right - y.right)]; })()`), [`Remove ${LONG} and its saved Personal API access key?`, true, LONG, 16], 'Remove\'s question with a name of 40 is whole, its buttons at the right');
  await both(t, 'tab-longest-remove', '#ao-long-name');
  await t.resize(460, 900);
  await settle(t); await settle(t);
  eq(await J(t, `(() => { const q = document.querySelector('#ao-ask-long-name'); const y = document.querySelector('#ao-rm-yes-long-name').getBoundingClientRect(); const e = document.querySelector('#ao-body-long-name').getBoundingClientRect(); return [q.getBoundingClientRect().height > 30, q.scrollWidth <= q.clientWidth + 1, Math.round(e.right - y.right)]; })()`), [true, true, 16], 'in a narrow window it wraps, and its buttons stay at the right');
  await both(t, 'narrow-longest-remove', '#ao-long-name');
  await t.close(); c.close();
  const f = await hooked({ base, view: 'board' });
  await until(f, `document.querySelector('#hdr-group').firstElementChild?.dataset.hpop === 'addons'`, 'the icon has a popout', 15000);
  await f.press('#hdr-group [data-hpop="addons"]');
  await until(f, `!!document.querySelector('#hdr-pop .hp-row[data-addon="long-name"]')`, 'the popout lists it');
  eq(await J(f, `(() => { const r = document.querySelector('#hdr-pop .hp-row[data-addon="long-name"]'); const n = r.querySelector('.hp-nm'); const p = document.querySelector('#hdr-pop').getBoundingClientRect(); return [n.closest('[title]')?.title ?? n.title, getComputedStyle(n).textOverflow, r.getBoundingClientRect().right <= p.right, [r.querySelector('.ao-ic').offsetWidth, r.querySelector('.ao-ic').offsetHeight]]; })()`), [LONG, 'ellipsis', true, [24, 24]], 'in the popout its end gives, with the whole name as its title, beside a tile of 24');
  await both(f, 'header-longest-name', null);
  await f.close();
  const w = await hooked({ base: `${base}/addon?id=long-name` });
  await w.resize(300, 500);
  await until(w, `!!document.querySelector('#vw-bar b')`, 'its window');
  eq(await J(w, `(() => { const n = document.querySelector('#vw-bar b'); return [n.title, n.textContent, getComputedStyle(n).textOverflow, document.documentElement.scrollWidth <= innerWidth]; })()`), [LONG, LONG, 'ellipsis', true], 'and in its window\'s bar, with the whole name as its title');
  await both(w, 'window-longest-name');
  await w.close();
}

/* =====================================================================
 * The setup: one step
 * ===================================================================== */

if (PART('setup')) {
  console.log('\nAdd opens the row where it stands: everything in one step');
  const h = await fresh();
  const t = await openTab(8);
  const opsBefore = h.ops('add').length;
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  eq([await listRows(t), await has(t, '#al-get-jira'), await J(t, `document.querySelector('#as').dataset.setup`)], [[...EIGHT].sort((x, y) => LISTED[x].name.localeCompare(LISTED[y].name)), false, 'list'], 'Add opens the row in its own place in the list, and its button goes');
  eq(await setupParts(t), ['What it does', 'Floors', 'Site', 'API token', 'Limit', 'Mode', 'Verbose', 'as-ft'], 'in it: what it does and its floors at the left, its settings in the manifest\'s order at the right, the foot; with one computer, no Host');
  eq(await setupDoes(t), DOES_JIRA, 'what it does, in the board\'s words and order');
  eq(await J(t, YES('#as-f-verbose')), YES_IS, 'a yes or no is one line, as a floor is: the box and its label at its right in the text\'s ink, with no label over it');
  ok(await inText(t, '#as-does li'), 'in the text\'s ink and not muted: it is what is being agreed to');
  eq(await setupFloors(t), [['All floors', false, false], ...FLOORS.map((f) => [f, false, false])], 'Floors: "All floors" first, and nothing is ticked beforehand');
  eq(await setupFoot(t), ['0.4.0', ['Cancel', false], ['Choose a floor', true]], 'the foot: the version, Cancel, and the button held and reading "Choose a floor" while none is ticked');
  eq(await J(t, `[[...document.querySelectorAll('#as input:not([type="checkbox"])')].map((i) => [i.id, i.type, i.getAttribute('placeholder')]), document.querySelectorAll('#as [id^="ao-save"], #as [data-ao="secret-save"]').length, document.querySelector('#as-in-mode').selectedOptions[0].textContent, document.querySelector('#as-help-token').textContent]`),
    [[['as-in-site', 'text', null], ['as-in-token', 'password', null], ['as-in-limit', 'number', 'Optional']], 0, 'Not set', 'Get a token'], 'a secret is a password field with no Save beside it; an empty field that is not required reads "Optional"; the help is one link under its field');
  await focusIs(t, 'as-in-site');
  ok(true, 'the first empty required setting has the focus');
  ok(await J(t, `(() => { const f = document.querySelector('#as-ft').getBoundingClientRect(); return f.bottom <= innerHeight && f.top > 0; })()`), 'its foot is in sight');
  eq([h.ops('add').length - opsBefore, (await sentBy(t)).length], [0, 0], 'nothing has been downloaded and nothing sent');
  await both(t, 'tab-setup-just-opened', '#set-page');

  console.log('\nan opened card takes the whole row it was in');
  await pressed(t, '#as-cancel');
  await setupGone(t);
  // Where each card stands, by the row and the column of its own grid.
  const places = (page, g = '#al-rows') => J(page, `(() => { const o = document.querySelector('${g}').getBoundingClientRect(); return [...document.querySelectorAll('${g} > .ac')].map((c) => { const r = c.getBoundingClientRect(); return [c.id.replace(/^(al-row|ao)-/, ''), Math.round(r.left - o.left), Math.round(r.top - o.top), Math.round(r.width)]; }); })()`);
  const shut = await places(t);
  const order = shut.map((c) => c[0]);
  const wide = await t.evalJs(`Math.round(document.querySelector('#al-rows').getBoundingClientRect().width)`);
  // Changelog: the second card, in the right column. Opened, Calendar at its left has to go under it.
  eq([order[1], shut[1][1] > 0, shut[1][2]], ['changelog', true, 0], '(Changelog is the second card, in the right column of the first row)');
  await t.evalJs(`document.querySelector('#al-row-changelog').scrollIntoView({ block: 'start' })`);
  const topOf = (page, id) => page.evalJs(`Math.round(document.querySelector('${id}').getBoundingClientRect().top)`);
  const topWas = await topOf(t, '#al-row-changelog');
  await t.press('#al-get-changelog');
  await setupOpen(t, 'changelog');
  await settle(t);
  const opened = await places(t);
  eq([opened.map((c) => c[0]), opened[1].slice(1), await topOf(t, '#al-row-changelog'), opened.filter((c) => c[1] === 0 && c[2] === 0).length], [order, [0, 0, wide], topWas, 1],
    'opened from the right column it is as wide as the grid and stays at the height it was pressed at, with no hole beside it; the cards\' order in the page does not change');
  const under = opened.filter((c) => c[0] !== 'changelog').sort((x, y) => x[2] - y[2] || x[1] - y[1]);
  eq([under.map((c) => c[0]), under[0][2] > 0], [order.filter((x) => x !== 'changelog'), true], 'the others flow after it in their own order');
  eq(await J(t, `(() => { const p = document.createElement('span'); p.style.color = 'var(--accent)'; document.body.append(p); const want = getComputedStyle(p).color; p.remove(); return [getComputedStyle(document.querySelector('#al-row-changelog')).borderTopColor === want, getComputedStyle(document.querySelector('#al-row-calendar')).borderTopColor === want]; })()`), [true, false], 'its border is the accent colour, and only its');
  await both(t, 'tab-open-right-column', '#set-page');
  await pressed(t, '#as-cancel');
  await setupGone(t);
  eq(await places(t), shut, 'closed, every card is back where it was');
  // Jira, the fourth: in two columns it is in the second row, in one it is the fourth.
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  await typeIn(t, '#as-in-site', 'kept.example');
  const before = await places(t);
  await t.resize(460, 900);
  await until(t, `getComputedStyle(document.querySelector('#al-rows')).gridTemplateColumns.split(' ').length === 1`, 'one column');
  await settle(t); await settle(t);
  const narrow = await places(t);
  const seq = (l) => [...l].sort((x, y) => x[2] - y[2] || x[1] - y[1]).map((c) => c[0]);
  eq([seq(before), seq(narrow), await cols(t), await value(t, '#as-in-site')], [[...order.slice(0, 2), 'jira', ...order.slice(2).filter((x) => x !== 'jira')], order, 1, 'kept.example'],
    'when the width leaves one column its row is worked out again: it stands in its own place in one column, with what was typed');
  eq(await J(t, `[...document.querySelectorAll('.ac-two > div')].map((d) => Math.round(d.getBoundingClientRect().left)).every((x, i, l) => x === l[0])`), true, 'and what is inside it is one column too');
  await both(t, 'narrow-open', '#set-page');
  await t.resize(920, 900);
  await until(t, `getComputedStyle(document.querySelector('#al-rows')).gridTemplateColumns.split(' ').length === 2`, 'two columns');
  await settle(t); await settle(t);
  eq(await places(t), before, 'and back at two columns it is where it was');
  await t.evalJs(`document.querySelector('#as-in-site').value = ''; document.querySelector('#as-in-site').dispatchEvent(new Event('input', { bubbles: true })); 'ok'`);

  console.log('\nwhat holds Add, and what does not');
  await pressed(t, '#as-fl-3');
  await until(t, `document.querySelector('#as-add').textContent === 'Add'`, 'a floor ticked');
  eq(await setupFoot(t), ['0.4.0', ['Cancel', false], ['Add', false]], 'with a floor ticked it is Add, though the Site and the API token are empty: only Floors hold it');
  await pressed(t, '#as-fl-3');
  await until(t, `document.querySelector('#as-add').disabled`, 'and with none it is held again');
  await pressed(t, '#as-fl-all');
  await until(t, `!document.querySelector('#as-add').disabled`, '"All floors" is one click');
  eq(await setupFloors(t), [['All floors', true, false], ...FLOORS.map((f) => [f, true, true])], '"All floors" is one click, and each floor is then ticked and held');
  await pressed(t, '#as-fl-all');

  console.log('\nwhat is typed stays while the page draws itself');
  await typeIn(t, '#as-in-site', 'northwind.atlassian.net');
  await pressed(t, '#as-fl-0');
  await t.evalJs(`(() => { const s = document.querySelector('#as-in-mode'); s.value = 'thorough'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await pressed(t, '#as-in-verbose');
  await typeIn(t, '#as-in-token', TOKEN);
  await t.evalJs(`document.querySelector('#as-in-token').setSelectionRange(3, 7); window.__at = window.scrollY; 'ok'`);
  await redraws(t);
  eq([await value(t, '#as-in-site'), await value(t, '#as-in-token'), await value(t, '#as-in-mode'), await t.evalJs(`document.querySelector('#as-in-verbose').checked`), (await setupFloors(t))[1], await focusOn(t), await J(t, `[document.querySelector('#as-in-token').selectionStart, document.querySelector('#as-in-token').selectionEnd]`), await t.evalJs(`window.scrollY === window.__at`)],
    ['northwind.atlassian.net', TOKEN, 'thorough', true, ['data-pipeline', true, false], 'as-in-token', [3, 7], true], 'through the page\'s redraws the settings, the key, the ticks, the focus, the selection and the scroll are as they were left');
  const heldBy = await J(t, `(() => { const s = ${JSON.stringify(TOKEN)}; return [document.documentElement.outerHTML.includes(s), [...document.querySelectorAll('*')].some((e) => [...e.attributes].some((x) => x.value.includes(s))), JSON.stringify(localStorage).includes(s) || JSON.stringify(sessionStorage).includes(s), [...document.querySelectorAll('input')].filter((i) => i.value.includes(s)).map((i) => i.id)]; })()`);
  eq([heldBy, t.console().some((l) => l.includes(TOKEN)), (await sentBy(t)).length], [[false, false, false, ['as-in-token']], false, 0], 'the key is in its field and nowhere else: not in the markup or an attribute, not in the browser\'s storage, not in the console, and not sent');
  await both(t, 'tab-setup-filled-in', '#set-page');

  console.log('\none thing is open at a time');
  await pressed(t, '#al-get-notes');
  await setupOpen(t, 'notes');
  eq(await J(t, `[document.querySelectorAll('.as').length, document.querySelector('#al-row-jira .as') !== null, document.querySelector('#al-get-jira')?.textContent]`), [1, false, 'Add'], 'opening another closes the first, whose Add is back');
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  eq([await value(t, '#as-in-site'), await value(t, '#as-in-token'), await value(t, '#as-in-mode'), (await setupFloors(t))[1]], ['northwind.atlassian.net', '', 'thorough', ['data-pipeline', true, false]], 'opened again, its plain values and its ticks are kept and the key is dropped');
  await focusIs(t, 'as-in-token');
  ok(true, 'and the focus goes to the key, the first required setting that is empty now');
  await typeIn(t, '#as-in-token', TOKEN);
  await pressed(t, '#as-cancel');
  await setupGone(t);
  eq([await focusOn(t), await t.evalJs(`[...document.querySelectorAll('input')].some((i) => i.value.includes(${JSON.stringify(TOKEN)}))`)], ['al-get-jira', false], 'Cancel closes it, and its Add has the focus');
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  eq([await value(t, '#as-in-site'), await value(t, '#as-in-token'), (await setupFloors(t)).some(([, on]) => on)], ['', '', false], 'Cancel drops what was typed and ticked');
  await typeIn(t, '#as-in-token', TOKEN);
  await t.key('Escape');
  await setupGone(t);
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  eq([await value(t, '#as-in-token'), await holds(t, TOKEN)], ['', CLEAN], 'and so does Escape');
  await t.key('Escape');
  await setupGone(t);

  console.log('\nwhere the focus goes');
  await pressed(t, '#al-get-pager');
  await setupOpen(t, 'pager');
  await focusIs(t, 'as-fl-0');
  eq(await setupParts(t), ['What it does', 'Floors', 'as-ft'], 'with nothing required, the first floor has the focus');
  await pressed(t, '#al-get-calendar');
  await setupOpen(t, 'calendar');
  await focusIs(t, 'as-add');
  eq([await setupParts(t), await setupFoot(t)], [['What it does', 'as-ft'], ['1.0.0', ['Cancel', false], ['Add', false]]], 'one with no tools and no window for a floor has no Floors: its Add has the focus and is not held');
  await pressed(t, '#as-cancel');
  await setupGone(t);

  console.log('\nin a browser: Escape closes the setup and not Settings');
  const b = await openBrowser(8);
  await pressed(b, '#al-get-jira');
  await setupOpen(b, 'jira');
  await focusIs(b, 'as-in-site');
  await b.type('half');
  await b.key('Escape');
  await setupGone(b);
  await sleep(300);
  eq([await b.evalJs(`document.getElementById('settings-dlg').open`), await focusOn(b)], [true, 'al-get-jira'], 'Escape in a field closes the setup; Settings stays open');
  await pressed(b, '#al-get-jira');
  await setupOpen(b, 'jira');
  await typeIn(b, '#as-in-site', 'kept.atlassian.net');
  await typeIn(b, '#as-in-token', TOKEN);
  await b.evalJs(`document.activeElement.blur(); 'ok'`);
  await b.key('Escape');
  await setupGone(b);
  await sleep(300);
  ok(await b.evalJs(`document.getElementById('settings-dlg').open`), 'with the focus in no field too');
  await b.key('Escape');
  await until(b, `!document.getElementById('settings-dlg').open`, 'and Escape again closes Settings');
  ok(true, 'and with nothing open Escape closes Settings, as ever');
  await openSettings(b);
  await b.evalJs(`document.querySelector('#ao-more').scrollIntoView({ block: 'start' })`);
  await rowsAre(b, 8);
  await pressed(b, '#al-get-jira');
  await setupOpen(b, 'jira');
  await typeIn(b, '#as-in-site', 'kept.atlassian.net');
  await typeIn(b, '#as-in-token', TOKEN);
  await closeSettings(b);
  eq(await b.evalJs(`[...document.querySelectorAll('input')].some((i) => i.value.includes(${JSON.stringify(TOKEN)}))`), false, 'Settings closed over an open setup: no key stays in a field nobody sees');
  await openSettings(b);
  await b.evalJs(`document.querySelector('#ao-more').scrollIntoView({ block: 'start' })`);
  await rowsAre(b, 8);
  eq(await has(b, '#as'), false, 'and at the next opening nothing is open');
  await pressed(b, '#al-get-jira');
  await setupOpen(b, 'jira');
  eq([await value(b, '#as-in-site'), await value(b, '#as-in-token')], ['', ''], 'plain values too are kept only until Settings closes');
  await b.close();
  await t.close();
}

/* =====================================================================
 * Add pressed: what is sent, and how it ends
 * ===================================================================== */

if (PART('add')) {
  console.log('\nAdd pressed: one request, and everything held until it is answered');
  const h = await fresh();
  const t = await openTab(8);
  await addFile('folder-viewer');
  await reload(t, 8);
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  await typeIn(t, '#as-in-site', 'northwind.atlassian.net');
  await typeIn(t, '#as-in-token', TOKEN);
  await typeIn(t, '#as-in-limit', '25');
  await pressed(t, '#as-fl-3');
  h.delay.add = 1500;
  await pressed(t, '#as-add');
  await until(t, `document.querySelector('#as-add')?.textContent === 'Adding…'`, 'Adding…');
  eq(await J(t, `[document.querySelector('#as-add').disabled, document.querySelector('#as-cancel').disabled, [...document.querySelectorAll('#as input, #as select')].every((i) => i.disabled), [...document.querySelectorAll('[id^="al-get-"]')].every((i) => i.disabled), [...document.querySelectorAll('#ao-box button')].every((i) => i.disabled)]`), [true, false, true, true, true],
    'the button reads "Adding…"; the fields, the other Add buttons and the box are held, and Cancel is not');
  const filesNow = (await J(t, 'window.__files')).length;
  await t.evalJs(`document.querySelector('#ao-box').scrollIntoView({ block: 'center' })`);
  await drop(t, zipOnDisk('while-adding', filesOf(GIVE.trello)), '#ao-box');
  await sleep(300);
  eq([(await J(t, 'window.__files')).length - filesNow, await t.evalJs('location.search'), await has(t, '#as')], [0, '?settings=1&section=addons', true], 'a zip let go meanwhile is not taken, and does not open in the page\'s place');
  await both(t, 'tab-adding', '#set-page');
  await setupGone(t);
  h.delay.add = 0;
  await until(t, `!!document.querySelector('#ao-jira')`, 'the row is there');
  const sum = entryOf(LISTED.jira).sha256;
  eq(await sentBy(t), [['add', { host_id: 'studio', list: 'jira', sha256: sum, floors: ['site-rebuild'], settings: { site: 'northwind.atlassian.net', token: TOKEN, limit: 25 } }]], 'one request with all of it: its computer, the list\'s own sum for what was shown, the floor ticked and the settings, a number as a number');
  await lineIs(t, 'jira', 'site-rebuild');
  eq([await J(t, `[...document.querySelectorAll('#ao-list > .ao')].map((r) => [r.id, r.classList.contains('open')])`), await t.evalJs(`document.querySelector('#ao-sw-jira').checked`), await focusOn(t), await has(t, '#al-row-jira'), await J(t, `(() => { const r = document.querySelector('#ao-jira').getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; })()`)],
    [[['ao-folder-viewer', false], ['ao-jira', false]], true, 'ao-press-jira', false, true], 'it worked: the row is the last of the added ones, on and closed, in sight and with the focus, and it is not in the list any more');
  const row = await rowOf('jira');
  eq([row.floors, row.listed ?? null, row.settings.map((x) => [x.key, x.sensitive ? x.set : x.value]), h.kept.jira], [['site-rebuild'], true, [['site', 'northwind.atlassian.net'], ['token', true], ['limit', 25], ['mode', null], ['verbose', null]], ['token']], 'on the board: its floor, its settings, and its key kept by its computer');
  eq(await holds(t, TOKEN), CLEAN, 'the key is nowhere on the page once it is sent');
  await both(t, 'tab-after-add-well', '#set-page');

  console.log('\na key left empty: added, and its row says what it needs');
  await api('/api/addons/remove', { id: 'jira' });
  await reload(t, 8);
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  await typeIn(t, '#as-in-site', 'northwind.atlassian.net');
  await pressed(t, '#as-fl-3');
  await pressed(t, '#as-add');
  await setupGone(t);
  await lineIs(t, 'jira', 'Needs its API token');
  await focusIs(t, 'ao-in-jira-token');
  eq([await t.evalJs(`document.querySelector('#ao-jira').classList.contains('open')`), (await sentBy(t)).at(-1)[1].settings], [true, { site: 'northwind.atlassian.net' }], 'a required key left empty does not hold Add: the row opens by itself, "Needs its API token", with that field focused');
  await both(t, 'tab-after-add-needs-key', '#set-page');

  console.log('\na key its service refuses');
  await api('/api/addons/remove', { id: 'jira' });
  await reload(t, 8);
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  await typeIn(t, '#as-in-site', 'northwind.atlassian.net');
  await typeIn(t, '#as-in-token', TOKEN);
  await pressed(t, '#as-fl-3');
  h.state.jira = { code: 'refused', field: 'token' };
  await pressed(t, '#as-add');
  await setupGone(t);
  await lineIs(t, 'jira', 'API token was refused');
  await focusIs(t, 'ao-in-jira-token');
  eq([(await rowOf('jira')) !== null, await t.evalJs(`!!document.querySelector('#ao-ok-jira-token') && document.querySelector('#ao-jira').classList.contains('open')`), await value(t, '#ao-in-jira-token')], [true, true, ''], 'a refused key does not undo the add: the row opens by itself with that field on Replace, focused');
  await both(t, 'tab-after-add-key-refused', '#set-page');
  delete h.state.jira;
  await api('/api/addons/remove', { id: 'jira' });

  console.log('\nReturn in a setup\'s field');
  /** Return as an input method has it, on a field: with a word still being composed, and as Safari ends one. */
  const composing = (sel, over) => t.evalJs(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...${JSON.stringify(over)} }))`);
  const added = () => h.ops('add').length;
  /** Whether a Return that should do nothing did nothing: no request in half a second, and the setup as it was. */
  const nothing = async (from) => { await sleep(500); return [(await sentBy(t)).length - from, await has(t, '#as') ? await setupFoot(t) : null]; };
  await reload(t, 8);
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  await typeIn(t, '#as-in-token', TOKEN);
  await typeIn(t, '#as-in-site', 'northwind.atlassian.net');
  await t.key('Enter');
  eq(await nothing(0), [0, ['0.4.0', ['Cancel', false], ['Choose a floor', true]]], 'with no floor chosen its button is held, and Return does nothing');
  await pressed(t, '#as-fl-3');
  await t.evalJs(`(() => { const i = document.querySelector('#as-in-token'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await t.press('#as-in-site');
  await t.key('Enter');
  eq([await value(t, '#as-in-token'), await nothing(0)], ['', [0, ['0.4.0', ['Cancel', false], ['Add', false]]]], 'with a required setting empty Return does nothing, in a field that is filled in too');
  await typeIn(t, '#as-in-token', TOKEN);
  await typeIn(t, '#as-in-site', 'northwind.atlassian.net');
  await composing('#as-in-site', { isComposing: true });
  await composing('#as-in-site', { keyCode: 229 });
  eq(await nothing(0), [0, ['0.4.0', ['Cancel', false], ['Add', false]]], 'a Return that ends a word an input method is composing does nothing');
  const addsBefore = added();
  h.delay.add = 1200;
  await t.press('#as-in-site');
  await t.key('Enter');
  await until(t, `document.querySelector('#as-add')?.textContent === 'Adding…'`, 'Return in a text field: Adding…');
  await t.key('Enter');
  await composing('#as-in-site', {});
  await setupGone(t);
  h.delay.add = 0;
  await until(t, `!!document.querySelector('#ao-jira')`, 'the card is there');
  eq([await sentBy(t), added() - addsBefore], [[['add', { host_id: 'studio', list: 'jira', sha256: sum, floors: ['site-rebuild'], settings: { site: 'northwind.atlassian.net', token: TOKEN } }]], 1], 'Return in a text field does what Add does, and Return again while it is adding does nothing: one request with all of it');
  await focusIs(t, 'ao-press-jira');
  for (const [sel, words, what] of [['#as-in-limit', '25', 'a number field'], ['#as-in-token', TOKEN, 'the key\'s field']]) {
    await api('/api/addons/remove', { id: 'jira' });
    await reload(t, 8);
    await pressed(t, '#al-get-jira');
    await setupOpen(t, 'jira');
    await typeIn(t, '#as-in-site', 'northwind.atlassian.net');
    await typeIn(t, '#as-in-token', TOKEN);
    await pressed(t, '#as-fl-3');
    await typeIn(t, sel, words);
    await t.key('Enter');
    await setupGone(t);
    await until(t, `!!document.querySelector('#ao-jira')`, 'the card is there');
    eq([(await sentBy(t)).length, (await sentBy(t))[0][1].settings], [1, { site: 'northwind.atlassian.net', token: TOKEN, ...(sel === '#as-in-limit' ? { limit: 25 } : {}) }], `and so does Return in ${what}`);
  }
  await pressed(t, '#ao-press-jira');
  await until(t, `!!document.querySelector('#ao-in-jira-site')`, 'the card is open');
  await typeIn(t, '#ao-in-jira-site', 'southwind.atlassian.net');
  await t.key('Enter');
  await waitFor(async () => (await rowOf('jira')).settings.find((x) => x.key === 'site').value === 'southwind.atlassian.net', 'the site is saved');
  eq([(await sentBy(t)).length, await has(t, '#ao-in-jira-site')], [2, true], 'an installed card\'s field keeps its own: Return saves it, in one request, and the card stays open');
  await api('/api/addons/remove', { id: 'jira' });

  console.log('\na download that fails: one line, and everything typed is still there');
  await reload(t, 8);
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  await typeIn(t, '#as-in-site', 'northwind.atlassian.net');
  await typeIn(t, '#as-in-token', TOKEN);
  await pressed(t, '#as-fl-3');
  const good = h.listed.jira;
  h.listed.jira = null;
  await pressed(t, '#as-add');
  await until(t, `!!document.querySelector('#as-note')`, 'the line');
  eq([await setupNote(t), await inText(t, '#as-note'), await J(t, `(() => { const n = document.querySelector('#as-note span').getBoundingClientRect(); const f = document.querySelector('#as-ft').getBoundingClientRect(); return [Math.round(document.querySelector('#as-add').getBoundingClientRect().right - n.right), n.bottom <= f.top]; })()`)], ["Studio Mac couldn't download it. Try again.", true, [0, true]], '"Studio Mac couldn\'t download it. Try again.", above the foot\'s buttons, right-aligned, in the text\'s ink');
  eq([await value(t, '#as-in-site'), await value(t, '#as-in-token'), (await setupFloors(t))[4], await setupFoot(t), (await rowOf('jira'))], ['northwind.atlassian.net', TOKEN, ['site-rebuild', true, false], ['0.4.0', ['Cancel', false], ['Add', false]], null], 'everything typed is still there, the key too, and Add is there to press; nothing was added');
  await both(t, 'tab-download-failed', '#set-page');
  await t.press('#as-does');
  await until(t, `!document.querySelector('#as-note')`, 'gone at the next press');
  ok(true, 'the line is gone at the next press');
  h.listed.jira = () => ({ ok: false, error: 'list_mismatch', detail: 'x' });
  await pressed(t, '#as-add');
  await until(t, `!!document.querySelector('#as-note')`, 'the line');
  eq(await setupNote(t), "The download doesn't match the list, so it wasn't added.", 'a size or a checksum that differs: "The download doesn\'t match the list, so it wasn\'t added."');
  // The computer's own causes, given to the page in the contract's shape.
  const CAUSES = [
    [504, refusedAs('addon_host_silent'), "Studio Mac didn't answer. Try again."],
    [409, refusedAs('no_host', { computer: 'Studio Mac' }), "Studio Mac isn't connected."],
    [409, refusedAs('host_old', { computer: 'Studio Mac' }), 'Studio Mac needs an update.'],
    [409, refusedAs('addon_host_cannot'), "Studio Mac can't run add-ons."],
    [409, refusedAs('addon_name_taken', { name: 'Jira' }), JIRA_ADDED],
    [409, refusedAs('addon_needs_board', { name: 'Jira', needs: '9.1.0' }), 'Jira needs Orchestratinator 9.1 or later.'],
    [500, {}, "That didn't work. Try again."],
  ];
  const said = [];
  for (const [status, body] of CAUSES) {
    await answerNext(t, '/api\\/addons\\/add$/', status, body);
    await pressed(t, '#as-add');
    await until(t, `!!document.querySelector('#as-note') && !document.querySelector('#as-add').disabled`, 'the answer and its line');
    said.push(await setupNote(t));
  }
  eq(said, CAUSES.map(([, , w]) => w), 'each other cause has its own line there, with the computer\'s name (the answers given by the check: a computer that says nothing, one not connected, one too old, one that runs no add-ons, a name that is taken, a newer board needed, anything else)');
  eq([await value(t, '#as-in-token'), await t.evalJs(`document.documentElement.outerHTML.includes(${JSON.stringify(TOKEN)})`)], [TOKEN, false], 'and through all of them the key is in its field and nowhere in the markup');

  console.log('\nCancel stops it');
  h.listed.jira = good;
  h.delay.add = 1500;
  await pressed(t, '#as-add');
  await until(t, `document.querySelector('#as-add')?.textContent === 'Adding…'`, 'Adding…');
  await pressed(t, '#as-cancel');
  await setupGone(t);
  eq([await has(t, '#al-get-jira'), await t.evalJs(`[...document.querySelectorAll('[id^="al-get-"], #ao-box button')].some((b) => b.disabled)`)], [true, false], 'Cancel while it is adding closes the setup, and nothing is held any more');
  h.delay.add = 0;
  await sleep(1800);
  if (await rowOf('jira')) await api('/api/addons/remove', { id: 'jira' });

  console.log('\nthe list moved on since it was shown');
  await reload(t, 8);
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  await typeIn(t, '#as-in-site', 'northwind.atlassian.net');
  await typeIn(t, '#as-in-token', TOKEN);
  await pressed(t, '#as-fl-3');
  const JIRA_5 = { ...LISTED.jira, version: '0.5.0', sites: ['atlassian.net', 'views.localhost', 'statuspage.io'], user_config: { ...LISTED.jira.user_config, team: { type: 'string', title: 'Team' } } };
  LS.index = listIndex(EIGHT, { jira: JIRA_5 });
  h.listed.jira = download(JIRA_5);
  await relist();
  const adds = h.ops('add').length;
  await pressed(t, '#as-add');
  await until(t, `document.querySelector('#as-ver')?.textContent === '0.5.0'`, 'the setup is drawn again from the new entry');
  eq([await setupDoes(t), await J(t, `[...document.querySelectorAll('#as-does .al-fresh')].map((x) => [x.textContent.replace(/ New$/, ''), Number(getComputedStyle(x).fontWeight) >= 600])`), h.ops('add').length - adds, await rowOf('jira')],
    [['Runs a program on this computer', 'Adds tools for your agents', 'Says it connects to atlassian.net, views.localhost, statuspage.io New', 'Adds a window'], [['statuspage.io', true]], 0, null],
    'nothing is added: the setup is drawn again from the new entry, with "New" on the line that has a site that was not there, that site last and in semibold');
  eq(await J(t, `(() => { const n = document.querySelector('#as-does .al-new'); const p = document.createElement('span'); p.style.color = 'var(--accent)'; n.parentElement.append(p); const want = getComputedStyle(p).color; p.remove(); return getComputedStyle(n).color === want; })()`), true, '"New" is in the accent colour');
  // The list is made every width from narrow to wide in turn: at some of them the address fits its line and "New" does not.
  // Said back: the widths where "New" is not on the line its address ends on, whether the address ever went to a next line, where anything stands out of the list, and where an address that fits a line was broken.
  const newAt = (host) => J(t, `(() => {
    const ul = document.querySelector('#as-does ul'); const li = ul.querySelector('.al-new').closest('li'); const b = li.querySelector('.al-fresh'); const n = b.querySelector('.al-new'); const text = b.firstChild; const was = text.data;
    const said = ${JSON.stringify(host ?? null)}; if (said) text.data = said.slice(0, -4);
    if (said) b.querySelector('.al-with').firstChild.data = said.slice(-4) + ' ';
    const range = document.createRange(); range.setStart(text, 0); range.setEnd(b.querySelector('.al-with').firstChild, 4);
    const lines = () => [...range.getClientRects()].filter((r) => r.width > 0);
    ul.style.width = '3000px'; const whole = lines().reduce((sum, r) => sum + r.width, 0) + n.offsetWidth + 12;
    const bad = [], over = [], cut = []; let turned = 0;
    for (let w = 200; w <= 420; w += 3) {
      ul.style.width = w + 'px';
      const at = n.getBoundingClientRect(); const box = li.getBoundingClientRect(); const all = lines(); const last = all.at(-1);
      if (at.top > last.bottom - 3 || at.bottom < last.top + 3) bad.push(w);
      if (last.top > box.top + 12) turned++;
      if (Math.max(at.right, ...all.map((r) => r.right)) > box.right + 1) over.push(w);
      if (whole < w && last.top - all[0].top > 3) cut.push(w);
    }
    ul.style.width = ''; text.data = was; if (said) b.querySelector('.al-with').firstChild.data = 'e.io ';
    return [bad, turned > 0, over, cut];
  })()`);
  eq(await newAt(), [[], true, [], []], '"New" is on the line its address ends on at every width of the list, and an address that fits a line is not broken for it');
  eq(await newAt('ticketsandstatuspagesforeverynorthwindengineeringoperation.example.com'), [[], true, [], []], 'and so it is after an address longer than the line, which breaks inside itself');
  eq([await value(t, '#as-in-site'), await value(t, '#as-in-token'), (await setupFloors(t))[4], await has(t, '#as-in-team'), (await setupFoot(t)).at(-1), await has(t, '#as-note')], ['northwind.atlassian.net', TOKEN, ['site-rebuild', true, false], true, ['Add', false], false], 'what was typed and ticked is kept, the setting it has now is there, and Add is to press');
  await both(t, 'tab-list-moved-on', '#set-page');
  await pressed(t, '#as-add');
  await setupGone(t);
  await until(t, `!!document.querySelector('#ao-jira')`, 'added');
  eq([(await rowOf('jira')).version, (await sentBy(t)).at(-1)[1].sha256], ['0.5.0', entryOf(JIRA_5).sha256], 'pressed again it is added, by the sum of what is shown now');
  await api('/api/addons/remove', { id: 'jira' });

  console.log('\nit left the list since it was shown');
  await reload(t, 8);
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  await pressed(t, '#as-fl-3');
  LS.index = listIndex(EIGHT.filter((x) => x !== 'jira'));
  await relist();
  await pressed(t, '#as-add');
  await until(t, `!!document.querySelector('#al-gone')`, 'the line over the list');
  await rowsAre(t, 7, 'the list is read again');
  eq([await text(t, '#al-gone'), await has(t, '#as'), await J(t, `document.querySelector('#al-gone').getBoundingClientRect().bottom <= document.querySelector('#al-rows').getBoundingClientRect().top`), await inText(t, '#al-gone')], ['Jira is no longer in the list.', false, true, true], 'the list is read again, and over its rows: "Jira is no longer in the list."');
  await both(t, 'tab-left-the-list', '#set-page');
  await t.press('#set-addons .set-h');
  await until(t, `!document.querySelector('#al-gone')`, 'gone at the next press');
  await t.close();

  console.log('\na board with one floor: it is not drawn, and it is used');
  for (const c of FLOORS.slice(0, 3)) await api('/api/admin/channel/archive', { channel: c });
  LS.index = listIndex(EIGHT);
  h.listed.jira = download(LISTED.jira);
  await relist();
  const o = await openTab(8);
  await pressed(o, '#al-get-jira');
  await setupOpen(o, 'jira');
  eq([await setupParts(o), (await setupFoot(o)).at(-1)], [['What it does', 'Site', 'API token', 'Limit', 'Mode', 'Verbose', 'as-ft'], ['Add', false]], 'with one floor on the board Floors is not drawn, and Add is not held');
  await pressed(o, '#as-add');
  await setupGone(o);
  await until(o, `!!document.querySelector('#ao-jira')`, 'added');
  eq([(await sentBy(o)).at(-1)[1].floors, (await rowOf('jira')).floors], [['site-rebuild'], ['site-rebuild']], 'and that floor is used');
  for (const c of FLOORS.slice(0, 3)) await api('/api/admin/channel/unarchive', { channel: c });
  await o.close();
}

/* =====================================================================
 * The box: a zip or a folder
 * ===================================================================== */

if (PART('box')) {
  console.log('\nthe box: a zip chosen');
  const h = await fresh();
  const t = await openTab(8);
  const c = await choosers(t);
  const jiraZip = zipOnDisk('jira', filesOf(GIVE.jira));
  const wrapped = zipOnDisk('jira-main', filesOf(GIVE.jira), { folder: 'jira-main/' });
  const o = await c.open('#ao-zip');
  await redraws(t);
  await c.give(o, jiraZip);
  await setupOpen(t, 'jira');
  eq([o.mode, c.opened.length, (await J(t, 'window.__files')).at(-1).slice(0, 2)], ['selectSingle', 1, ['file', 'application/zip']], '"Choose zip…" opens the browser\'s own chooser for one file; chosen after two seconds of redraws it is taken, and it goes to the board whole');
  eq([await has(t, '#ao-box'), await J(t, `[document.querySelector('#as').dataset.setup, !!document.querySelector('#ao-own #ab-row-jira #as'), !!document.querySelector('#ab-row-jira .ac-det'), document.querySelector('#ab-row-jira .ac-by').textContent, document.querySelector('#ab-row-jira .ac-sum').textContent]`)], [false, ['box', true, false, 'by Dana Reyes', JIRA.description]],
    'its setup takes the box\'s place, drawn as one more row of the list with no Details');
  eq([await setupParts(t), await setupDoes(t), await setupFoot(t), (await setupFloors(t)).some(([, on]) => on)], [['What it does', 'Floors', 'Site', 'API token', 'Limit', 'Mode', 'Verbose', 'as-ft'], DOES_JIRA, ['0.3.1', ['Cancel', false], ['Choose a floor', true]], false],
    'the same parts as a listed one\'s: what it does, its settings, its floors with none ticked, its version and Cancel');
  await focusIs(t, 'as-in-site');
  await both(t, 'tab-zip-setup', '#set-page');
  await t.evalJs(`document.querySelector('#as-does').scrollIntoView({ block: 'center' })`);
  await drop(t, jiraZip, '#as-does');
  await sleep(1500);
  eq([(await J(t, 'window.__files')).length, await t.evalJs('location.search')], [1, '?settings=1&section=addons'], 'while a file\'s setup stands in the box\'s place there is no box: a drop is not taken, and does not open in the page\'s place');
  await pressed(t, '#as-cancel');
  await setupGone(t);
  eq([await seen(t, '#ao-box'), await focusOn(t)], [true, 'ao-zip'], 'Cancel brings the box back');
  await c.choose('#ao-zip', wrapped);
  await setupOpen(t, 'jira');
  ok(true, 'a zip with everything inside one folder is taken, as GitHub\'s own "Download ZIP" is');
  await typeIn(t, '#as-in-site', 'northwind.atlassian.net');
  await typeIn(t, '#as-in-token', TOKEN);
  await pressed(t, '#as-fl-0');
  await pressed(t, '#as-add');
  await setupGone(t);
  await lineIs(t, 'jira', 'data-pipeline');
  const added = (await sentBy(t)).at(-1)[1];
  eq([Object.keys(added), added.settings, h.given.at(-1).right, h.given.at(-1).names, (await rowOf('jira')).from_file ?? null, await focusOn(t), await seen(t, '#ao-box')], [['host_id', 'file', 'floors', 'settings'], { site: 'northwind.atlassian.net', token: TOKEN }, true, ['addon.json', 'connector.js', 'icon.svg', 'view.html'], true, 'ao-press-jira', true],
    'Add sends which file it was, by the board\'s sum of it, and that computer is handed the same files; the row is there and the box is back');
  await api('/api/addons/remove', { id: 'jira' });

  console.log('\na folder chosen: only the files its manifest names are sent');
  const JUNK = { 'README.md': 'read me', 'secret.env': 'KEY=1', 'node_modules/x/index.js': 'x', 'view.html.bak': 'old', '.DS_Store': 'x' };
  const jiraDir = onDisk('jira-folder', { ...filesOf(GIVE.jira), ...JUNK });
  const f0 = await c.choose('#ao-folder', jiraDir);
  await setupOpen(t, 'jira');
  eq([(await J(t, 'window.__files')).at(-1), await setupFoot(t)], [['file', 'application/json', ['addon.json', 'connector.js', 'icon.svg', 'view.html']], ['0.3.1', ['Cancel', false], ['Choose a floor', true]]], 'of a chosen folder the page sends addon.json and the three files it names, and no other: not its README, its .env or its node_modules');
  await pressed(t, '#as-cancel');
  await setupGone(t);

  console.log('\ndropped: anywhere on the app\'s screen');
  const over = await drop(t, jiraDir, '#al-row-calendar', { held: async () => { await until(t, `document.querySelector('#ao-box').classList.contains('over')`, 'the box is lit'); const r = await J(t, `(() => { const cs = getComputedStyle(document.querySelector('#ao-box')); const p = document.createElement('span'); p.style.cssText = 'color: var(--accent); background: color-mix(in srgb, var(--accent) 8%, transparent)'; document.body.append(p); const w = getComputedStyle(p); const out = [cs.borderTopColor === w.color, cs.backgroundColor === w.backgroundColor]; p.remove(); return out; })()`); await both(t, 'tab-held-over', '#set-page'); return r; } });
  eq(over, [true, true], 'held over any part of the screen, the box\'s border is the accent colour with an 8% ground of it');
  await setupOpen(t, 'jira');
  eq([(await J(t, 'window.__files')).at(-1)[2], await J(t, `document.querySelectorAll('.ad.over').length`)], [['addon.json', 'connector.js', 'icon.svg', 'view.html'], 0], 'a folder let go on a row of the list is taken, and of it only the files its manifest names');
  await pressed(t, '#as-cancel');
  await setupGone(t);
  await t.evalJs(`document.querySelector('#set-addons .set-h').scrollIntoView({ block: 'center' })`);
  await drop(t, wrapped, '#set-addons .set-h');
  await setupOpen(t, 'jira');
  ok(true, 'and a zip let go on the heading');
  await pressed(t, '#as-cancel');
  await setupGone(t);
  // One folder with everything inside another, as an unpacked "Download ZIP" is.
  onDisk('trello-nested', Object.fromEntries(Object.entries(filesOf(GIVE.trello)).map(([n, x]) => [`trello-main/${n}`, x])));
  await drop(t, `${DISK}/trello-nested`, '#ao-box');
  await setupOpen(t, 'trello');
  await pressed(t, '#as-cancel');
  await setupGone(t);
  await c.choose('#ao-folder', `${DISK}/trello-nested`);
  await setupOpen(t, 'trello');
  eq((await J(t, 'window.__files')).slice(-2).map((x) => x[2]), [['addon.json', 'connector.js'], ['addon.json', 'connector.js']], 'a folder with everything inside one folder is taken too, dropped or chosen');
  await pressed(t, '#as-cancel');
  await setupGone(t);
  // What an author writes is drawn as text, wherever it is.
  const HOSTILE = '<img src=x onerror="window.__ran=1">';
  await c.choose('#ao-zip', zipOnDisk('hostile', filesOf({ manifest: { ...TRELLO, id: 'hostile', name: '<b>Bold</b>', description: HOSTILE, author: { name: '<i>x</i>' }, user_config: { a: { type: 'string', title: '<u>t</u>', description: `"${HOSTILE}`, help_url: 'https://example.com/"><b>', help_label: '<s>h</s>' }, b: { type: 'string', title: 'B', options: ['<b>1</b>'] } } } })));
  await setupOpen(t, 'hostile');
  eq(await J(t, `(() => { const r = document.querySelector('#ab-row-hostile'); return [r.querySelector('.ac-nm').textContent, r.querySelector('.ac-sum').textContent, r.querySelector('.ac-by').textContent, r.querySelector('#as-f-a label').textContent, r.querySelector('#as-help-a').textContent, r.querySelectorAll('b, i, u, s, img').length, window.__ran ?? null]; })()`), ['<b>Bold</b>', HOSTILE, 'by <i>x</i>', '<u>t</u>', '<s>h</s>', 0, null],
    'what an author wrote is drawn as text: markup in a name, a summary, an author, a label or a link is read as its letters');
  await pressed(t, '#as-cancel');
  await setupGone(t);
  // More than a hundred in it: a folder's reader gives them a hundred at a time.
  const many = onDisk('trello-many', { ...Object.fromEntries(Array.from({ length: 130 }, (_, i) => [`a-${String(i).padStart(3, '0')}.txt`, 'x'])), ...filesOf(GIVE.trello) });
  await drop(t, many, '#ao-box');
  await setupOpen(t, 'trello');
  eq((await J(t, 'window.__files')).at(-1)[2], ['addon.json', 'connector.js'], 'a folder with 132 files in it is read to its end');
  await pressed(t, '#as-cancel');
  await setupGone(t);
  await drag(t, 'dragEnter', jiraZip, '#ao-box'); await drag(t, 'dragOver', jiraZip, '#ao-box');
  await until(t, `document.querySelector('#ao-box').classList.contains('over')`, 'lit');
  // Chrome's own dragleave, as it is when a drag leaves the window: this one is made here, since the driver's cancelled drag sends the page none.
  await t.evalJs(`document.querySelector('#ao-box').dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: null })); 'ok'`);
  await until(t, `!document.querySelector('#ao-box').classList.contains('over')`, 'and not when it is taken away');
  ok(true, 'taken away again, the box is as it was (the event made by the check)');

  console.log('\nwhat is not taken: one line under the box');
  const bad = async (paths, want, name, how = 'zip') => {
    if (how === 'drop') await drop(t, paths, '#ao-box'); else await c.choose(`#ao-${how}`, paths);
    await refusedIs(t, want);
    const at = await J(t, `(() => { const l = document.querySelector('#ao-refusal').getBoundingClientRect(); const b = document.querySelector('#ao-box').getBoundingClientRect(); return l.top >= b.bottom && !document.querySelector('#as') && ![...document.querySelectorAll('#ao-box button')].some((x) => x.disabled); })()`);
    await both(t, `tab-refused-${name}`, '#ao-foot');
    return at;
  };
  writeFileSync(`${DISK}/notes.zip`, 'this is no zip');
  let before = (await J(t, 'window.__files')).length;
  ok(await bad(`${DISK}/notes.zip`, "That isn't an add-on.", 'not-a-zip'), 'not a zip: "That isn\'t an add-on.", under the box, which is there to use');
  ok(await inText(t, '#ao-refusal'), 'in the text\'s ink');
  eq((await J(t, 'window.__files')).length, before, '(and it is not sent)');
  await pressed(t, '#set-addons .set-h');
  await until(t, `!document.querySelector('#ao-refusal')`, 'gone at the next press');
  ok(true, 'gone at the next press');
  ok(await bad(zipOnDisk('no-manifest', { 'README.md': 'x' }), "That isn't an add-on.", 'no-manifest'), 'a zip with no manifest at its top: the same');
  before = (await J(t, 'window.__files')).length;
  ok(await bad(onDisk('plain', { 'README.md': 'x', 'src/a.js': 'y' }), "That isn't an add-on.", 'plain-folder', 'folder'), 'a folder with none: the same');
  eq((await J(t, 'window.__files')).length, before, '(and nothing of it is sent)');
  ok(await bad(zipOnDisk('broken', { ...filesOf(GIVE.trello), 'addon.json': JSON.stringify({ ...TRELLO, version: 'one' }) }), `That add-on can't be read: ${validateManifest({ ...TRELLO, version: 'one' }, { connector: 15 }).fault.replace(/\.$/, '')}.`, 'not-valid'), 'a manifest that is not valid: "That add-on can\'t be read: <the validator\'s first fault>."');
  ok(await bad(onDisk('broken-dir', { ...filesOf(GIVE.trello), 'addon.json': '{ not json' }), "That add-on can't be read: addon.json is not JSON.", 'not-json', 'folder'), 'a folder whose addon.json cannot be parsed is sent, and the board says what is wrong with it');
  writeFileSync(`${DISK}/big.zip`, Buffer.concat([Buffer.from('PK'), Buffer.alloc(14 * 1024 * 1024)]));
  before = (await J(t, 'window.__files')).length;
  ok(await bad(`${DISK}/big.zip`, 'Too big. 13 MB at most.', 'too-big'), 'a zip over what the board takes: "Too big. 13 MB at most."');
  const bigDir = onDisk('big-dir', { ...filesOf(GIVE.trello), 'connector.js': 'x'.repeat(5 * 1024 * 1024) });
  ok(await bad(bigDir, 'connector.js is too big. 4 MB at most.', 'too-big-folder', 'folder'), 'a folder with a file over 4 MB: "connector.js is too big. 4 MB at most."');
  eq((await J(t, 'window.__files')).length, before, '(neither is sent)');
  ok(await bad(zipOnDisk('big-view', { ...filesOf(GIVE['folder-viewer']), 'view.html': ' '.repeat(4 * 1024 * 1024 + 1) }), 'view.html is too big. 4 MB at most.', 'too-big-in-a-zip'), 'a zip with one in it: the same line with that file\'s name, by the board\'s own answer');
  const wide = GIVE['folder-viewer'];
  const four = 4 * 1024 * 1024 - 100;
  ok(await bad(onDisk('big-whole', { 'addon.json': `${JSON.stringify({ ...wide.manifest, id: 'big-whole', ...PROGRAM, sites: ['example.org'] })}${' '.repeat(four - 2000)}`, ...(wide.icon ? { 'icon.svg': wide.icon } : {}), 'connector.js': 'x'.repeat(four), 'view.html': 'x'.repeat(four) }), 'Too big. 13 MB at most.', 'too-big-together', 'folder'), 'a folder whose files are each under 4 MB and too much together: "Too big. 13 MB at most.", by the board\'s answer');
  // Three megabytes each: over 4 MB together, and each under what one may be.
  const two = GIVE['folder-viewer'];
  await c.choose('#ao-folder', onDisk('two-large', { ...filesOf({ ...two, manifest: { ...two.manifest, id: 'two-large', name: 'Two large', ...PROGRAM, sites: ['example.org'] } }), 'connector.js': `// ${'x'.repeat(3 * 1024 * 1024)}`, 'view.html': `<!-- ${'x'.repeat(3 * 1024 * 1024)} -->` }));
  await setupOpen(t, 'two-large', 30000);
  ok(true, 'a connector and a view of 3 MB each are taken: the 4 MB is each file\'s');
  before = (await J(t, 'window.__files')).length;
  await pressed(t, '#as-cancel');
  await setupGone(t);
  ok(await bad([jiraZip, wrapped], 'One at a time.', 'two', 'drop'), 'two dropped at once: "One at a time."');
  eq((await J(t, 'window.__files')).length, before, '(and neither is sent)');
  ok(await bad(zipOnDisk('newer', filesOf({ manifest: { ...TRELLO, id: 'newer', name: 'Newer', compatibility: { orchestratinator: '>=9.1.0' } } })), 'Newer needs Orchestratinator 9.1 or later.', 'needs-board'), 'one that needs a newer board: "Newer needs Orchestratinator 9.1 or later."');
  eq(await J(t, `[...document.querySelectorAll('#ao-refusal button')].map((b) => b.textContent)`), ['Check for updates'], 'with Check for updates');
  await addFile('jira', { floors: ['site-rebuild'] });
  await reload(t, 7);
  ok(await bad(zipOnDisk('same-name', filesOf({ manifest: { ...TRELLO, id: 'other-jira', name: 'Jira' } })), JIRA_ADDED, 'name-taken'), 'another add-on has that name: "An add-on called Jira is already added."');
  await drop(t, zipOnDisk('trello', filesOf(GIVE.trello)), '#ao-box');
  await setupOpen(t, 'trello');
  ok(!(await has(t, '#ao-refusal')), 'the line is gone at the next drop, and a good one is taken');
  const again1 = await focusOn(t);
  await pressed(t, '#as-cancel');
  await setupGone(t);

  console.log('\nwhat somebody typed is not lost to a wrong file, and the file the board let go is sent again');
  await pressed(t, '#al-get-notes');
  await setupOpen(t, 'notes');
  await typeIn(t, '#as-in-folder', 'work');
  await c.choose('#ao-zip', `${DISK}/notes.zip`);
  await refusedIs(t, "That isn't an add-on.");
  eq(await value(t, '#as-in-folder'), 'work', 'a wrong file closes nothing: the open setup keeps what was typed');
  await c.choose('#ao-zip', `${DISK}/trello.zip`);
  await setupOpen(t, 'trello');
  eq(await J(t, `[document.querySelectorAll('.as').length, !!document.querySelector('#al-row-notes .as')]`), [1, false], 'a right one closes it and opens its own: one thing at a time');
  await pressed(t, '#as-fl-0');
  const sentFiles = (await J(t, 'window.__files')).length;
  await answerNext(t, '/api\\/addons\\/add$/', 409, refusedAs('file_gone'));
  await pressed(t, '#as-add');
  await setupGone(t);
  await until(t, `!!document.querySelector('#ao-trello')`, 'added');
  eq([(await J(t, 'window.__files')).length - sentFiles, (await sentBy(t)).slice(-2).map(([w]) => w)], [1, ['add', 'add']], 'a file the board no longer holds is sent again by the page itself, once, and then added (the first answer given by the check)');
  await answerNext(t, '/api\\/addons\\/file/', 409, refusedAs('addon_changed'));
  await c.choose('#ao-zip', jiraZip);
  await refusedIs(t, "That didn't work. Choose it again.");
  ok(true, 'anything that will not come right by itself: "That didn\'t work. Choose it again." (the answer given by the check)');
  await t.close();
  c.close();

  console.log('\nin a browser: a drop counts in the section, and nowhere else does it do anything');
  await fresh();
  const b = await openBrowser(8);
  const at0 = await b.evalJs('location.href');
  await b.evalJs(`document.querySelector('#set-addons').scrollIntoView({ block: 'start' })`);
  const lit = await drop(b, jiraZip, '#al-row-calendar', { held: () => sleep(200).then(() => b.evalJs(`document.querySelector('#ao-box').classList.contains('over')`)) });
  await setupOpen(b, 'jira');
  eq([lit, await b.evalJs(`document.getElementById('settings-dlg').open`)], [true, true], 'let go on the Add-ons section it is taken');
  await both(b, 'browser-zip-setup', null);
  await b.key('Escape');
  await setupGone(b);
  before = (await J(b, 'window.__files')).length;
  await b.evalJs(`document.querySelector('#set-updates').scrollIntoView({ block: 'center' })`);
  const lit2 = await drop(b, jiraZip, '#set-updates', { held: () => sleep(200).then(() => b.evalJs(`document.querySelector('#ao-box').classList.contains('over')`)) });
  await drop(b, jiraZip, { x: 20, y: 500 });
  await sleep(800);
  eq([lit2, (await J(b, 'window.__files')).length - before, await has(b, '#as'), await b.evalJs('location.href') === at0, await b.evalJs(`document.getElementById('settings-dlg').open`)], [false, 0, false, true, true], 'elsewhere in Settings, or beside it, it does nothing: nothing is lit or sent, and the browser does not open the file in the page\'s place');
  await b.evalJs(`document.querySelector('#set-addons').scrollIntoView({ block: 'start' })`);
  await pressed(b, '#ao-fold');
  await drop(b, jiraZip, '#ao-h');
  await sleep(500);
  eq((await J(b, 'window.__files')).length - before, 0, 'nor on a section that is folded');
  await pressed(b, '#ao-fold');
  await b.close();
}

/* =====================================================================
 * Replace, and Add again…
 * ===================================================================== */

if (PART('again')) {
  const h = await fresh();
  const T1 = GIVE.jira;
  const JIRA_NEXT = { ...T1, manifest: { ...JIRA, version: '0.3.2', sites: [...JIRA.sites, 'example.org'] } };
  const nextZip = zipOnDisk('jira-next', filesOf(JIRA_NEXT));
  const sameZip = zipOnDisk('jira-same', filesOf(T1));
  await addFile('jira', { floors: ['site-rebuild'], settings: { site: 'northwind.atlassian.net', token: TOKEN, limit: 25, mode: 'fast', verbose: true } });
  await waitFor(async () => (await rowOf('jira')).state.code === 'ok', 'Jira is added and well').catch(async (e) => { throw new Error(`${e.message}: the board says ${JSON.stringify((await rowOf('jira')).state)}, its computer kept ${JSON.stringify(h.kept.jira)}, fetched ${JSON.stringify(h.fetched.map((f) => f.status))}, was asked ${JSON.stringify(h.seen.map((w) => [w.kind, w.payload?.op]))}`); });
  const t = await openTab(7);
  const c = await choosers(t);

  console.log('\na file with the id of one already added: Replace');
  await c.choose('#ao-zip', nextZip);
  await setupOpen(t, 'jira');
  eq([await setupFoot(t), await J(t, `[document.querySelector('#as').dataset.setup, !!document.querySelector('#ao-jira.open'), !!document.querySelector('#ao-box')]`)], [['0.3.2 · replaces 0.3.1', ['Cancel', false], ['Replace', false]], ['box', false, false]],
    'its setup opens in the box\'s place with Replace for Add, and the foot\'s left says "0.3.2 · replaces 0.3.1"');
  eq([await value(t, '#as-in-site'), await value(t, '#as-in-limit'), await value(t, '#as-in-mode'), await t.evalJs(`document.querySelector('#as-in-verbose').checked`), await setupFloors(t)], ['northwind.atlassian.net', '25', 'fast', true, [['All floors', false, false], ...FLOORS.map((f) => [f, f === 'site-rebuild', false])]], 'its plain settings are filled in and its floors are ticked');
  eq([(await setupDoes(t)).find((l) => /connects/.test(l)), await J(t, `[...document.querySelectorAll('#as-does .al-fresh')].map((x) => x.textContent.replace(/ New$/, ''))`)], ['Says it connects to atlassian.net, views.localhost, example.org New', ['example.org']], 'the site the added one did not have is marked "New"');
  eq([await value(t, '#as-in-token'), await has(t, '#as-saved-token'), await focusIs(t, 'as-in-token').then(() => true)], ['', false, true], 'its secret\'s field is empty, not "Saved", and has the focus: a file that merely calls itself jira is not handed the key given to another program');
  await both(t, 'tab-replace', '#set-page');
  await pressed(t, '#as-add');
  await setupGone(t);
  await lineIs(t, 'jira', 'Needs its API token');
  let row = await rowOf('jira');
  eq([row.version, row.floors, row.settings.find((s) => s.key === 'site').value, row.settings.find((s) => s.key === 'token').set, (await sentBy(t)).at(-1)[1].again ?? null, h.kept.jira], ['0.3.2', ['site-rebuild'], 'northwind.atlassian.net', false, null, []], 'replaced with no new key: its floors and settings are kept, its key is gone from its computer, and the row reads "Needs its API token"');
  await focusIs(t, 'ao-in-jira-token');
  ok(true, 'open, with that field focused');

  console.log('\nAdd again… on the row itself: the same add-on, and its key is kept');
  await api('/api/addons/set', { id: 'jira', settings: { token: TOKEN2 } });
  await waitFor(async () => (await rowOf('jira')).state.code === 'ok', 'Jira has its key');
  await lineIs(t, 'jira', 'site-rebuild', 15000);
  if (!(await has(t, '#ao-body-jira'))) await pressed(t, '#ao-press-jira');
  eq(await J(t, `[...document.querySelectorAll('#ao-ft-jira button')].map((b) => [b.textContent, b.className])`), [['Add again…', 'btn'], ['Remove', 'btn dg']], 'one that came from a file has "Add again…" on its last line, before Remove, in the plain style');
  await t.evalJs(`document.querySelector('#ao-jira').scrollIntoView({ block: 'center' })`);
  await both(t, 'tab-from-a-file-open-row', '#set-page');
  await pressed(t, '#al-get-notes');
  await setupOpen(t, 'notes');
  eq(await has(t, '#ao-list .ao.open'), false, 'a setup opened closes the row that was open: one thing is open on the whole screen');
  await pressed(t, '#ao-press-jira');
  await until(t, `!!document.querySelector('#ao-body-jira')`, 'the row again');
  eq(await has(t, '#as'), false, 'and a row opened closes the setup');
  await pressed(t, '#ao-again-jira');
  await until(t, `!!document.querySelector('#ao-body-jira #ao-box')`, 'the row\'s body is the box');
  eq(await J(t, `[[...document.querySelectorAll('#ao-body-jira button')].map((b) => b.textContent), document.querySelectorAll('.ad').length, !!document.querySelector('#ao-foot'), document.activeElement.id]`), [['Choose zip…', 'Choose folder…', 'Cancel'], 1, false, 'ao-zip'], 'the open row\'s body becomes the box with Cancel under it, and the one at the foot of the screen is away: one box at a time');
  await both(t, 'tab-add-again-box', '#set-page');
  await t.key('Escape');
  await until(t, `!document.querySelector('#ao-body-jira #ao-box') && !!document.querySelector('#ao-foot #ao-box')`, 'Escape puts the row back');
  eq([await focusOn(t), await has(t, '#ao-body-jira')], ['ao-again-jira', true], 'Escape puts the row\'s body and the foot\'s box back, with the focus on "Add again…"');
  await pressed(t, '#ao-again-jira');
  await pressed(t, '#ao-again-no');
  await until(t, `!!document.querySelector('#ao-foot #ao-box')`, 'and so does Cancel');
  await pressed(t, '#ao-again-jira');
  await until(t, `!!document.querySelector('#ao-body-jira #ao-box')`, 'the box in the row');
  await c.choose('#ao-zip', zipOnDisk('trello2', filesOf(GIVE.trello)));
  await refusedIs(t, "That's a different add-on.");
  eq(await J(t, `[document.querySelector('#ao-body-jira').contains(document.querySelector('#ao-refusal')), !!document.querySelector('#as')]`), [true, false], 'a file with another id: "That\'s a different add-on.", under that box');
  await both(t, 'tab-add-again-different', '#ao-jira');
  await drop(t, onDisk('jira-next-dir', filesOf(JIRA_NEXT)), '#al-rows');
  await setupOpen(t, 'jira');
  eq([await J(t, `[document.querySelector('#as').dataset.setup, document.querySelector('#ao-body-jira').contains(document.querySelector('#as')), document.querySelectorAll('.ad').length]`), await setupFoot(t), await J(t, `[document.querySelector('#as-saved-token')?.textContent, document.querySelector('#as-rep-token')?.textContent, !!document.querySelector('#as-in-token')]`)], [['row', true, 0], ['0.3.2', ['Cancel', false], ['Replace', false]], ['Saved', 'Replace', false]],
    'a folder let go anywhere has that one meaning: its setup opens in the row, with Cancel and Replace, and its key is "Saved" with Replace');
  eq([await setupParts(t), await value(t, '#as-in-site'), (await setupFloors(t)).filter(([, on]) => on).map(([n]) => n), await J(t, `document.querySelectorAll('#as .al-new').length`)], [['What it does', 'Floors', 'Site', 'API token', 'Limit', 'Mode', 'Verbose', 'as-ft'], 'northwind.atlassian.net', ['site-rebuild'], 0], 'its settings and its floors are there as it has them; nothing in it is new against what is added now');
  await both(t, 'tab-add-again-setup', '#set-page');
  await pressed(t, '#as-rep-token');
  await focusIs(t, 'as-in-token');
  eq(await J(t, `[document.querySelector('#as-in-token').value, !!document.querySelector('#as-no-token'), document.querySelectorAll('#as-f-token .ibtn').length]`), ['', true, 1], 'Replace beside it brings an empty field with ✕; there is no Save, because the button saves it');
  await t.type(TOKEN3);
  await pressed(t, '#as-no-token');
  await until(t, `!!document.querySelector('#as-saved-token')`, '✕ puts "Saved" back');
  await pressed(t, '#as-fl-0');
  await pressed(t, '#as-add');
  await setupGone(t);
  await waitFor(async () => (await rowOf('jira')).floors.length === 2, 'the floor ticked there is on it');
  row = await rowOf('jira');
  const last = (await sentBy(t)).filter(([w]) => w === 'add').at(-1)[1];
  eq([last.again, last.settings ?? null, row.settings.find((s) => s.key === 'token').set, h.kept.jira, row.floors.slice().sort(), row.state.code], [true, null, true, ['token'], ['data-pipeline', 'site-rebuild'], 'ok'], 'Replace says it is the same add-on (`again`), so its computer keeps the key; what was typed and put back is not sent; the floor ticked there is on it');
  await lineIs(t, 'jira', '2 floors');
  eq([await has(t, '#ao-body-jira'), await focusOn(t), await seen(t, '#ao-foot #ao-box')], [true, 'ao-press-jira', true], 'the row stays open and the foot\'s box is back');

  console.log('\nits files are missing');
  await h.says('jira', { code: 'missing' });
  await lineIs(t, 'jira', 'Its files are missing', 15000);
  eq([await acts(t, 'jira'), await J(t, `[...document.querySelectorAll('#ao-body-jira button')].map((b) => b.textContent)`), await bodyParts(t, 'jira')], [['Add again…'], ['Remove'], ['Floors', 'end']], '"Add again…" is in its foot, once, and inside it are only its floors and the last line');
  await both(t, 'tab-missing-from-a-file', '#ao-jira');
  await pressed(t, '#ao-again-jira');
  await until(t, `!!document.querySelector('#ao-body-jira #ao-box')`, 'it opens the box in the row');
  delete h.state.jira;
  await c.choose('#ao-zip', sameZip);
  await setupOpen(t, 'jira');
  await pressed(t, '#as-add');
  await setupGone(t);
  await lineIs(t, 'jira', '2 floors', 15000);
  row = await rowOf('jira');
  eq([row.version, row.floors.slice().sort(), row.settings.find((s) => s.key === 'token').set], ['0.3.1', ['data-pipeline', 'site-rebuild'], true], 'added again, the row keeps its place, its floors and its key');

  console.log('\nits computer away: the button is held, with that computer\'s line');
  await pressed(t, '#ao-again-jira');
  await until(t, `!!document.querySelector('#ao-body-jira #ao-box')`, 'the box');
  await c.choose('#ao-zip', sameZip);
  await setupOpen(t, 'jira');
  h.away = true;
  await waitFor(() => h.quiet, 'the stand-in host has stopped asking');
  await sleep(400);
  db.prepare(`UPDATE hosts SET last_seen = datetime('now', '-10 minutes') WHERE host_id = 'studio'`).run();
  await until(t, `!!document.querySelector('#as-cannot')`, 'the line', 20000);
  eq([await text(t, '#as-cannot'), (await setupFoot(t)).at(-1), await J(t, `document.querySelector('#as-cannot').nextElementSibling.id`)], ["Studio Mac isn't connected.", ['Replace', true], 'as-ft'], '"Studio Mac isn\'t connected." above the buttons, and Replace is held');
  await both(t, 'tab-add-again-computer-away', '#ao-jira');
  h.last = 0; h.away = false;
  await until(t, `!document.querySelector('#as-cannot') && !document.querySelector('#as-add').disabled`, 'back, the line goes', 20000);
  ok(true, 'its computer back, the line goes and Replace is there to press');
  await pressed(t, '#as-cancel');
  await t.close();
  c.close();
}

/* =====================================================================
 * An update
 * ===================================================================== */

if (PART('update')) {
  const h = await fresh();
  const NOTES = LISTED.notes;
  await addListed('notes', { floors: ['site-rebuild'], settings: { folder: 'work', key: TOKEN } });
  const move = async (m) => { LS.index = listIndex(EIGHT, { notes: m }); h.listed.notes = download(m); await relist(); await api('/api/addons/list'); };
  const t = await openTab(7);
  const offered = async (to) => { await reload(t, 7); await lineIs(t, 'notes', 'Update available', 20000); await until(t, `document.querySelector('#ao-update-notes')?.title === 'Update to ${to}'`, `Update, to ${to}`); };

  console.log('\nan update that asks for nothing more: the press is the yes');
  await move({ ...NOTES, version: '1.0.1' });
  await reload(t, 7);
  await lineIs(t, 'notes', 'Update available', 20000);
  eq([await tone(t, 'notes'), await has(t, '#ao-body-notes'), await has(t, '#al-row-notes')], ['', false, false], 'the row says "Update available", muted, and does not open by itself; nothing of it is in the list');
  eq([await acts(t, 'notes'), await t.evalJs(`document.querySelector('#ao-update-notes').title`)], [['Update'], 'Update to 1.0.1'], 'Update is in its foot, titled "Update to 1.0.1"');
  await both(t, 'tab-update-offered', '#set-page');
  await t.evalJs(`window.__lines = []; new MutationObserver(() => { const r = document.querySelector('#ao-notes'); if (r && !r.querySelector('#ao-update-notes')) window.__lines.push(r.querySelector('#ao-ln-notes').textContent); }).observe(document.querySelector('#set-addons'), { childList: true, subtree: true, characterData: true, attributes: true }); 'ok'`);
  h.delay.add = 2500;
  // Its first check has not come back when it is added.
  h.state.notes = { code: 'checking' };
  await pressed(t, '#ao-update-notes');
  await until(t, `document.querySelector('#ao-update-notes')?.textContent === 'Downloading…'`, 'Downloading…');
  eq([await line(t, 'notes'), await has(t, '#as')], ['Update available', false], 'pressed it reads "Downloading…", the row\'s line stays, and nothing is asked');
  await both(t, 'tab-update-downloading', '#ao-notes');
  await until(t, `!document.querySelector('#ao-update-notes')`, 'updated', 15000);
  h.delay.add = 0;
  let row = await rowOf('notes');
  eq([row.version, row.floors, row.settings.map((s) => [s.key, s.sensitive ? s.set : s.value]), await has(t, '#ao-body-notes'), await has(t, '#ao-update-notes'), await focusOn(t), (await sentBy(t)).at(-1)[1]], ['1.0.1', ['site-rebuild'], [['folder', 'work'], ['key', true]], false, false, 'ao-press-notes', { host_id: 'studio', list: 'notes', sha256: entryOf({ ...NOTES, version: '1.0.1' }).sha256 }],
    'updated by the one press, its floors, its setting and its key kept; the card stays closed, and its Settings has the focus, since the button that was pressed is gone');
  await lineIs(t, 'notes', 'Checking…', 8000);
  eq(await J(t, `[...new Set(window.__lines)]`), ['site-rebuild', 'Checking…'], 'updated, the row never says "Update available" again: its normal line for the first second of its check, then "Checking…"');
  await h.says('notes', null);
  await lineIs(t, 'notes', 'site-rebuild', 15000);

  console.log('\na failure is one line beside the button');
  await move({ ...NOTES, version: '1.0.2' });
  await offered('1.0.2');
  h.listed.notes = null;
  await pressed(t, '#ao-update-notes');
  await until(t, `!!document.querySelector('#ao-update-said-notes')`, 'the line');
  eq([await acts(t, 'notes'), await line(t, 'notes'), await inText(t, '#ao-update-said-notes')], [['Update', "Studio Mac couldn't download it. Try again."], 'Update available', true], '"Studio Mac couldn\'t download it. Try again." is the card\'s one line, and its foot still says "Update available"');
  await both(t, 'tab-update-failed', '#ao-notes');

  console.log('\nan update that asks for more: its setup, in the row');
  const MORE = { ...NOTES, version: '1.1.0', sites: ['example.org', 'example.com'], ...WINDOW, user_config: { ...NOTES.user_config, team: { type: 'string', title: 'Team', required: true } } };
  await move(MORE);
  await offered('1.1.0');
  await pressed(t, '#ao-update-notes');
  await setupOpen(t, 'notes');
  eq([await J(t, `[document.querySelector('#as').dataset.setup, document.querySelector('#ao-body-notes').children.length, document.querySelectorAll('.ad').length]`), await setupParts(t), await setupFoot(t)], [['row', 1, 1], ['What it does', 'Team', 'as-ft'], ['1.1.0', ['Cancel', false], ['Update', false]]],
    'the open row\'s body becomes the setup: what it does, the setting the new version adds, the new version, Cancel and Update; no floors, for it keeps them');
  eq(await setupDoes(t), ['Runs a program on this computer', 'Adds tools for your agents', 'Says it connects to example.org, example.com New', 'Adds a window New'], 'with "New" on each line and site the added one did not have');
  await focusIs(t, 'as-in-team');
  await t.type('Platform');
  await both(t, 'tab-update-asks-for-more', '#set-page');
  await pressed(t, '#as-cancel');
  await until(t, `!!document.querySelector('#ao-update-notes')`, 'Cancel');
  eq([(await rowOf('notes')).version, await focusOn(t), await has(t, '#ao-body-notes')], ['1.0.1', 'ao-update-notes', false], 'Cancel leaves it as it was, the card closed as it was before the press, with the focus on Update');
  await pressed(t, '#ao-update-notes');
  await setupOpen(t, 'notes');
  eq(await value(t, '#as-in-team'), '', '(and what was typed is dropped)');
  await typeIn(t, '#as-in-team', 'Platform');
  await pressed(t, '#as-add');
  await setupGone(t);
  await until(t, `!!document.querySelector('#ao-notes') && !document.querySelector('#ao-update-notes')`, 'updated', 15000);
  row = await rowOf('notes');
  eq([row.version, row.floors, row.settings.map((s) => [s.key, s.sensitive ? s.set : s.value]), (await sentBy(t)).at(-1)[1].floors ?? null], ['1.1.0', ['site-rebuild'], [['folder', 'work'], ['key', true], ['team', 'Platform']], null], 'Update adds it with the new setting, and its floors, settings and key are kept');

  console.log('\nits window open across an update');
  const shownIn = `(() => { const f = document.querySelector('#vw-frame'); return !!f && !f.classList.contains('under'); })()`;
  const nw = await hooked({ base: `${base}/addon?id=notes` });
  await until(nw, shownIn, 'the view of Notes 1.1.0 is shown in its window', 20000);
  await nw.evalJs(`document.querySelector('#vw-frame').dataset.was = '1.1.0'; 'ok'`);
  const reads = await asked(nw, '/api\\/addons$/');
  await t.front();
  await nw.front();
  await until(nw, `window.__asked.filter((x) => /api\\/addons$/.test(x)).length > ${reads}`, 'come back to, the window reads its row again');
  await sleep(600);
  eq(await J(nw, `[document.querySelectorAll('iframe').length, document.querySelector('#vw-frame')?.dataset.was ?? null]`), [1, '1.1.0'], 'a view\'s window that reads its row again at the same version keeps its frame: the view is not started again by a read');
  await t.front();
  await move({ ...MORE, version: '1.1.1' });
  await offered('1.1.1');
  await pressed(t, '#ao-update-notes');
  await waitFor(async () => (await rowOf('notes')).version === '1.1.1', 'Notes is 1.1.1');
  await until(nw, `(() => { const f = document.querySelector('#vw-frame'); return !!f && f.dataset.was !== '1.1.0'; })()`, 'the window open across the update has a new frame', 20000);
  await nw.front();
  await until(nw, shownIn, 'and the new view is shown', 20000);
  eq(await J(nw, `[document.querySelectorAll('iframe').length, document.querySelector('#vw-frame').dataset.was ?? null, !!document.querySelector('#vw-cover')]`), [1, null, false],
    'updated while its window is open, the view is made again from what the board holds now: one frame, a new one, and no cover (the old view does not go on running over the new version\'s tools)');
  await nw.close();
  await t.front();

  console.log('\nless, or a new setting only, is no reason to ask');
  await move({ ...MORE, version: '1.2.0', sites: ['example.org'], user_config: { ...MORE.user_config, squad: { type: 'string', title: 'Squad', required: true } } });
  await offered('1.2.0');
  await t.evalJs(`window.__sawSetup = false; new MutationObserver(() => { if (document.querySelector('#as')) window.__sawSetup = true; }).observe(document.body, { childList: true, subtree: true }); 'ok'`);
  await pressed(t, '#ao-update-notes');
  await lineIs(t, 'notes', 'Needs its Squad', 20000);
  eq([await t.evalJs('window.__sawSetup'), (await rowOf('notes')).version], [false, '1.2.0'], 'an update that names fewer sites and needs a new setting is made at once, and its row says "Needs its Squad"');

  console.log('\na fault comes first, and Off says nothing');
  await api('/api/addons/set', { id: 'notes', settings: { squad: 'x' } });
  await move({ ...MORE, version: '1.3.0' });
  await h.says('notes', { code: 'not_answering', said: 'Error: boom' });
  await reload(t, 7);
  await lineIs(t, 'notes', "Isn't answering", 15000);
  if (!(await has(t, '#ao-body-notes'))) await pressed(t, '#ao-press-notes');
  eq(await J(t, `[...document.querySelectorAll('#ao-ct-notes button')].map((b) => b.textContent)`), ['Try again', 'Update', 'Settings'], 'a fault\'s line comes first, and Update stands after its own action: the update may be the cure');
  await h.says('notes', null);

  console.log('\nits files are missing, and it is in the list: Add again… downloads it');
  await h.says('notes', { code: 'missing' });
  await reload(t, 7);
  await lineIs(t, 'notes', 'Its files are missing', 15000);
  if (!(await has(t, '#ao-body-notes'))) await pressed(t, '#ao-press-notes');
  eq([(await rowOf('notes')).update, await J(t, `[...document.querySelectorAll('#ao-ct-notes button, #ao-body-notes button')].map((b) => b.textContent)`)], ['1.3.0', ['Add again…', 'Settings', 'Remove']], 'one from the list has "Add again…" in its foot, and though the list has a newer version there is no Update beside it');
  await move({ ...MORE, version: '1.2.0', sites: ['example.org'], user_config: { ...MORE.user_config, squad: { type: 'string', title: 'Squad', required: true } } });
  await reload(t, 7);
  await lineIs(t, 'notes', 'Its files are missing', 15000);
  if (!(await has(t, '#ao-body-notes'))) await pressed(t, '#ao-press-notes');
  await pressed(t, '#ao-again-notes');
  await setupOpen(t, 'notes', 15000);
  eq([await J(t, `document.querySelector('#as').dataset.setup`), await setupFoot(t), await J(t, `[document.querySelector('#as-saved-key')?.textContent, document.querySelector('#as-in-folder').value]`), (await setupFloors(t)).filter(([, on]) => on).map(([n]) => n)], ['row', ['1.2.0', ['Cancel', false], ['Replace', false]], ['Saved', 'work'], ['site-rebuild']], 'its setup is drawn in the row with Replace, for the version it had: its settings, its key "Saved", its floors');
  delete h.state.notes;
  await pressed(t, '#as-add');
  await setupGone(t);
  await lineIs(t, 'notes', 'site-rebuild', 15000);
  row = await rowOf('notes');
  eq([row.version, row.settings.find((s) => s.key === 'key').set, h.kept.notes], ['1.2.0', true, ['key']], 'it is downloaded again, and its key is kept');
  await t.close();

  console.log('\nthe hint beside Check for updates');
  const b = await openBrowser(7);
  eq(await J(b, `[...document.querySelectorAll('#set-updates .set-check')].map((l) => l.textContent.replace(/\\s+/g, ' ').trim()).filter((s) => s.startsWith('Check for updates'))`),
    ['Check for updates — once a day, from GitHub, add-ons included. Off, the board contacts GitHub only when you press Check now or view the list of add-ons.'], 'it says what Off still leaves: Check now, and viewing the list of add-ons');
  await b.evalJs(`document.querySelector('#set-updates').scrollIntoView({ block: 'center' })`);
  await both(b, 'browser-updates-hint', '#set-updates');
  await b.close();
}

/* =====================================================================
 * "Check now": the list read again at a press (SPEC 2d)
 * ===================================================================== */

if (PART('check')) {
  const h = await fresh();
  const NOTES = LISTED.notes;
  await addListed('notes', { floors: ['site-rebuild'], settings: { folder: 'work', key: TOKEN } });
  await api('/api/addons/list');
  const t = await openTab(7);
  const btn = () => J(t, `(() => { const e = document.querySelector('#ao-check'); if (!e) return null; const r = e.getBoundingClientRect(); return { word: e.textContent, title: e.title, name: e.getAttribute('aria-label'), busy: e.getAttribute('aria-disabled'), off: e.disabled, wide: r.width >= 88, btn: e.classList.contains('btn'), on: e.parentElement.querySelector('.set-h')?.id ?? null, right: r.left > e.parentElement.querySelector('.set-h').getBoundingClientRect().left }; })()`);
  const wordIs = (w, ms = 6000) => until(t, `document.querySelector('#ao-check')?.textContent === ${JSON.stringify(w)}`, `the button reads "${w}"`, ms);

  console.log('\n"Check now", with one installed: on the first heading line');
  eq(await btn(), { word: 'Check now', title: 'Look for new add-ons and updates', name: 'Check now, add-ons', busy: null, off: false, wide: true, btn: true, on: 'ao-have-h', right: true }, 'an ordinary button on the "Installed" line, at its right, 88 px at least, named for a screen reader');
  eq([await has(t, '#ao-update-notes'), await has(t, '#al-failed')], [false, false], '(nothing is offered yet, and no line stands under the heading)');
  await both(t, 'tab-check-rest', '#set-page');

  console.log('\na press inside the ten minutes reads the list again');
  LS.index = listIndex(EIGHT, { notes: { ...NOTES, version: '1.0.1' } }); h.listed.notes = download({ ...NOTES, version: '1.0.1' });
  LS.delay = 1200;
  let hits = LS.hits.length;
  await t.evalJs(`document.querySelector('#ao-check').focus(); 'ok'`);
  await pressed(t, '#ao-check');
  await wordIs('Checking…');
  // Its place from the heading's right end, not from the page's left: a shot leaves the page with no scrollbar for a moment, and on Windows that is 15 px (core-windows).
  const left = await t.evalJs(`(() => { const e = document.querySelector('#ao-check'); return Math.round(e.parentElement.getBoundingClientRect().right - e.getBoundingClientRect().left); })()`);
  eq([(await btn()).busy, (await btn()).off, await focusOn(t), await t.evalJs(`document.querySelectorAll('#al-rows .al-row').length`), await has(t, '#al-state')], ['true', false, 'ao-check', 7, false], 'Checking…: aria-disabled and not disabled, the focus still on it, every card still there and no spinner');
  await both(t, 'tab-check-checking', '#set-page');
  await t.evalJs(`document.querySelector('#ao-check').click(); 'ok'`);
  await wordIs('Checked');
  LS.delay = 0;
  eq([LS.hits.length - hits, await t.evalJs(`(() => { const e = document.querySelector('#ao-check'); return Math.round(e.parentElement.getBoundingClientRect().right - e.getBoundingClientRect().left); })()`) === left, await focusOn(t)], [1, true, 'ao-check'], 'Checked: the list was asked once, a second press while it read did nothing, the button did not move and has the focus');
  await lineIs(t, 'notes', 'Update available', 4000);
  eq(await t.evalJs(`document.querySelector('#ao-update-notes')?.title`), 'Update to 1.0.1', 'and the installed one says "Update available" with no reload: its row was read after the list');
  await both(t, 'tab-check-checked', '#set-page');
  await wordIs('Check now', 5000);
  eq((await btn()).busy, null, 'two seconds on it reads "Check now" again');

  console.log('\nnothing changed: the same words, and no sentence');
  const before = await text(t, '#set-addons');
  hits = LS.hits.length;
  await pressed(t, '#ao-check');
  await wordIs('Checked');
  await wordIs('Check now', 5000);
  eq([LS.hits.length - hits, await text(t, '#set-addons')], [1, before], 'read again, and the section says what it said');

  console.log('\nthe list cannot be reached, with cards on the screen');
  LS.mode = 503;
  await pressed(t, '#ao-check');
  await until(t, `!!document.querySelector('#al-failed')`, 'the line under the heading');
  eq([await text(t, '#al-failed'), (await btn()).word, await has(t, '#al-again'), await t.evalJs(`document.querySelectorAll('#al-rows .al-row').length`), await t.evalJs(`document.querySelector('#ao-update-notes')?.title`), await t.evalJs(`document.querySelector('#al-failed').previousElementSibling?.classList.contains('am-h')`)],
    ["Can't reach the list.", 'Check now', false, 7, 'Update to 1.0.1', true], 'every card stays, the update is still offered, "Can\'t reach the list." stands under the button\'s heading with no Try again, and the button is at rest at once');
  await both(t, 'tab-check-unreachable', '#set-page');
  LS.mode = 'bad';
  await pressed(t, '#ao-check');
  await until(t, `document.querySelector('#al-failed')?.textContent === "Can't read the list."`, 'a list that cannot be read says so on the same line');
  eq(await t.evalJs(`document.querySelectorAll('#al-rows .al-row').length`), 7, '(and its cards stay too)');
  LS.mode = 'ok';
  await pressed(t, '#ao-check');
  await wordIs('Checked');
  eq(await has(t, '#al-failed'), false, 'the line is gone at the next press');
  LS.mode = 503;
  await wordIs('Check now', 5000);
  await pressed(t, '#ao-check');
  await until(t, `!!document.querySelector('#al-failed')`, 'the line again');
  LS.mode = 'ok';
  await t.evalJs(`aoListRead(); 'ok'`);
  await until(t, `!document.querySelector('#al-failed')`, 'an ordinary read of the list that works takes the line away: it is no longer so');
  LS.mode = 503;
  await pressed(t, '#ao-check');
  await until(t, `!!document.querySelector('#al-failed')`, 'the line once more');
  LS.mode = 'ok';
  await pressed(t, '#ao-press-notes');
  await until(t, `!document.querySelector('#al-failed')`, 'and any press in the section puts it away, as it does the section\'s other passing lines');
  await t.close();

  console.log('\n"Check now" with none installed, and where nothing was ever read');
  await fresh();
  LS.mode = 503;
  const e = await openTab();
  await until(e, `document.querySelector('#al-state')?.dataset.state === 'unreachable'`, 'the list\'s own state');
  eq([await e.evalJs(`document.querySelector('#ao-check')?.parentElement.querySelector('.set-h')?.id`), await has(e, '#al-again'), await has(e, '#al-failed')], ['ao-h', true, false], 'the button is on the "Add-ons" line; the list\'s own words keep their Try again, and no second line stands under the heading');
  LS.mode = 'ok';
  await pressed(e, '#ao-check');
  await rowsAre(e, 8);
  eq(await has(e, '#al-state'), false, 'pressed there, it reads the list and draws it');
  await both(e, 'tab-check-none', '#set-page');
  await e.close();
  await fresh({ list: NINE });
  const b = await openBrowser(9);
  eq([await b.evalJs(`document.querySelector('#ao-check')?.parentElement.classList.contains('set-bld-head')`), await b.evalJs(`document.querySelector('#ao-check')?.previousElementSibling?.id`)], [true, 'ao-h'], 'in a browser it is on the "Add-ons" line, beside the fold');
  await both(b, 'browser-check-rest', '#set-addons');
  await pressed(b, '#ao-fold');
  await until(b, `!document.querySelector('#ao-check')`, 'folded, the button is not drawn');
  await pressed(b, '#ao-fold');
  await until(b, `!!document.querySelector('#ao-check')`, 'and unfolded it is back');
  await b.resize(420, 900);
  await settle(b);
  eq(await J(b, `(() => { const c = document.querySelector('#ao-check').getBoundingClientRect(), h = document.querySelector('#ao-h').getBoundingClientRect(), q = document.querySelector('#al-q').getBoundingClientRect(); return [Math.abs((c.top + c.bottom) / 2 - (h.top + h.bottom) / 2) < 8, q.top >= c.bottom, c.right <= innerWidth]; })()`), [true, true, true], 'at 420 with the search there: the heading and the button share the first line, and the search is under both');
  await both(b, 'browser-check-420-search', '#set-addons');
  await b.close();
  await addListed('notes', { floors: ['site-rebuild'], settings: { folder: 'work', key: TOKEN } });
  const b2 = await openBrowser();
  await b2.resize(740, 900);
  await settle(b2);
  await both(b2, 'browser-check-740-one', '#set-addons');
  await b2.close();
  await fresh({ list: ['notes'] });
  await addListed('notes', { floors: ['site-rebuild'], settings: { folder: 'work', key: TOKEN } });
  const all = await openTab(0);
  eq([await all.evalJs(`document.querySelector('#ao-check')?.parentElement.querySelector('.set-h')?.id`), await has(all, '#ao-more-h')], ['ao-have-h', false], 'with everything installed the button is on "Installed", and there is no "More add-ons" for it to be on');
  await both(all, 'tab-check-all-installed', '#set-page');
  await all.close();
}

/* =====================================================================
 * Everyday tools: the ones that run without asking
 * ===================================================================== */

if (PART('everyday')) {
  console.log('\nwhat its tools are said to be');
  const h = await fresh();
  const RUNS = 'Runs a program on this computer';
  const LINES = { none: 'Adds tools for your agents', some: 'Adds tools your agents can use, some without asking', all: 'Adds tools your agents can use without asking' };
  const M = (version, everyday, tools = ['look', 'write', 'wipe']) => ({ ...LISTED.changelog, version, sites: ['example.org'], server: { ...PROGRAM.server, tools, ...(everyday ? { everyday } : {}) } });
  const put = async (m) => { LS.index = listIndex(EIGHT, { changelog: m }); h.listed.changelog = download(m); await relist(); await api('/api/addons/list'); };
  const t = await openTab(8);
  const said = [];
  for (const [name, m] of [['none', M('1.0.0')], ['all', M('1.0.0', ['look', 'write', 'wipe'])], ['some', M('1.0.0', ['look'])]]) {
    await put(m);
    await reload(t, 8);
    await until(t, `!!document.querySelector('#al-get-changelog')`, 'its card');
    await pressed(t, '#al-get-changelog');
    await setupOpen(t, 'changelog');
    said.push((await setupDoes(t))[1]);
    await both(t, `everyday-${name}`, '#as-does');
  }
  eq(said, [LINES.none, LINES.all, LINES.some], 'none of them, all of them, and some of them run without asking: one line each, and only the one for none is as it was');

  await addListed('changelog', { floors: ['site-rebuild'] });
  await reload(t, 7);
  await until(t, `!!document.querySelector('#ao-press-changelog')`, 'added');
  await pressed(t, '#ao-press-changelog');
  await until(t, `!!document.querySelector('#ao-f-changelog--does')`, 'its card open');
  const inCard = () => J(t, `[...document.querySelectorAll('#ao-f-changelog--does li')].map((l) => l.textContent.trim())`);
  eq((await inCard())[1], LINES.some, 'added, its own card says the same');
  await pressed(t, '#ao-press-changelog');

  console.log('\nan update with one more of them asks, though the words stay');
  const offered = async (to) => { await reload(t, 7); await until(t, `document.querySelector('#ao-update-changelog')?.title === 'Update to ${to}'`, `Update, to ${to}`, 20000); };
  await put(M('1.0.1', ['look', 'write']));
  await offered('1.0.1');
  await pressed(t, '#ao-update-changelog');
  await setupOpen(t, 'changelog');
  eq([await setupDoes(t), (await setupFoot(t)).at(-1), (await rowOf('changelog')).version], [[RUNS, `${LINES.some} New`, 'Says it connects to example.org'], ['Update', false], '1.0.0'], 'its setup is drawn with "New" on that line and nothing is updated until Update is pressed');
  await both(t, 'everyday-update-asks', '#ao-changelog');
  await pressed(t, '#as-cancel');
  await setupGone(t);

  console.log('\na tool more that asks, or one fewer that does not, is no reason to');
  await put(M('1.0.2', ['look'], ['look', 'write', 'wipe', 'more']));
  await offered('1.0.2');
  await t.evalJs(`window.__sawSetup = false; new MutationObserver(() => { if (document.querySelector('#as')) window.__sawSetup = true; }).observe(document.body, { childList: true, subtree: true }); 'ok'`);
  await pressed(t, '#ao-update-changelog');
  await waitFor(async () => (await rowOf('changelog')).version === '1.0.2', 'updated');
  eq(await t.evalJs('window.__sawSetup'), false, 'a new tool that will ask when it is used is not asked about here');
  await t.close();
  const b = await openBrowser(7);
  await until(b, `!!document.querySelector('#ao-press-changelog')`, 'the browser\'s card');
  await pressed(b, '#ao-press-changelog');
  await until(b, `!!document.querySelector('#ao-f-changelog--does')`, 'open');
  await both(b, 'everyday-some-740', '#ao-changelog');
  await b.close();
}

/* =====================================================================
 * Two computers
 * ===================================================================== */

if (PART('hosts')) {
  console.log('\ntwo computers: the setup has Host');
  const h = await fresh();
  const mini = hosts.find((x) => x.id === 'mini') ?? makeHost('mini', 'Mac mini');
  Object.assign(mini, { away: false, last: 0, addons: 1 });
  const adds = [mini, h].map((x) => x.ops('add').length);
  for (const id of NINE) mini.listed[id] = download(LISTED[id]);
  await waitFor(async () => (await api('/api/addons')).body.can_add.length === 2, 'the board lists two computers');
  const t = await openTab(8);
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  await until(t, `!!document.querySelector('#as-host')`, 'Host is drawn');
  const hostOf = () => J(t, `(() => { const s = document.querySelector('#as-host'); return [[...s.options].map((o) => o.textContent), s.selectedOptions[0].textContent]; })()`);
  eq([(await setupParts(t)).slice(0, 4), await hostOf(), (await setupDoes(t))[0]], [['What it does', 'Host', 'Floors', 'Site'], [['Mac mini', 'Studio Mac'], CONTAINER ? 'Studio Mac' : 'Mac mini'], CONTAINER ? 'Runs a program on this computer' : 'Runs a program on Mac mini'],
    'under what it does, opened on the computer the page is on when that one can take it');
  await both(t, 'tab-setup-two-computers', '#set-page');
  const setHost = (id) => t.evalJs(`(() => { const s = document.querySelector('#as-host'); s.focus(); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await setHost('mini');
  await until(t, `/Mac mini/.test(document.querySelector('#as-does li').textContent)`, 'the first line follows it');
  await redraws(t);
  eq([(await setupDoes(t))[0], (await hostOf())[1]], ['Runs a program on Mac mini', 'Mac mini'], '"Runs a program on Mac mini" follows the choice, which stays through the redraws');
  await pressed(t, '#as-fl-3');
  await pressed(t, '#as-add');
  await setupGone(t);
  eq([(await rowOf('jira')).host_id, mini.ops('add').length - adds[0], h.ops('add').length - adds[1]], ['mini', 1, 0], 'and it is added on that computer');
  await lineIs(t, 'jira', 'Needs its Site', 15000);
  await api('/api/addons/set', { id: 'jira', settings: { site: 'x.atlassian.net', token: TOKEN } });
  await lineIs(t, 'jira', 'site-rebuild on Mac mini', 20000);
  ok(true, 'with two computers the row names its own: "site-rebuild on Mac mini"');

  console.log('\none that cannot take it');
  mini.away = true;
  await waitFor(() => mini.quiet, 'Mac mini has stopped asking');
  await sleep(300);
  db.prepare(`UPDATE hosts SET last_seen = datetime('now', '-10 minutes') WHERE host_id = 'mini'`).run();
  await waitFor(async () => (await api('/api/addons')).body.can_add.length === 1, 'the board says one can');
  await reload(t, 7);
  await pressed(t, '#al-get-notes');
  await setupOpen(t, 'notes');
  await until(t, `!!document.querySelector('#as-host')`, 'Host');
  eq((await hostOf())[1], 'Studio Mac', 'the select opens on one that can take it');
  await pressed(t, '#as-fl-3');
  await setHost('mini');
  await until(t, `!!document.querySelector('#as-cannot')`, 'its line');
  eq([await text(t, '#as-cannot'), await J(t, `document.querySelector('#as-f--host').contains(document.querySelector('#as-cannot'))`), (await setupFoot(t)).at(-1)], ["Mac mini isn't connected.", true, ['Add', true]], 'one that cannot take it can be chosen: "Mac mini isn\'t connected." under the select, with Add held');
  await both(t, 'tab-setup-computer-cannot', '#set-page');
  await setHost('studio');
  await until(t, `!document.querySelector('#as-cannot') && !document.querySelector('#as-add').disabled`, 'the other one');
  ok(true, 'the other chosen, the line goes and Add is there to press');
  await pressed(t, '#as-cancel');

  console.log('\nneither can');
  h.away = true;
  await waitFor(() => h.quiet, 'Studio Mac has stopped asking');
  await sleep(300);
  db.prepare(`UPDATE hosts SET last_seen = datetime('now', '-10 minutes')`).run();
  await waitFor(async () => (await api('/api/addons')).body.can_add.length === 0, 'the board has no computer to add on');
  await reload(t, 7);
  await until(t, `document.querySelectorAll('[id^="al-cannot-"]').length === 2`, 'two lines', 20000);
  eq(await J(t, `[...document.querySelectorAll('.al-line')].map((l) => l.textContent.trim())`), ['Waiting for Mac mini', 'Waiting for Studio Mac'], 'one line for each computer over the list');
  await both(t, 'tab-two-computers-away', '#set-page');
  h.last = 0; h.away = false;
  await until(t, `!document.querySelector('[id^="al-cannot-"]') && !!document.querySelector('#al-get-notes')`, 'one of them back', 25000);
  ok(true, 'one of them back, both lines go and Add appears');
  await t.close();
  await api('/api/addons/remove', { id: 'jira' });
}

/* =====================================================================
 * An add-on that is signed in to. The board's routes and states are this
 * tree's; the computer that opens the service's page is the stand-in, and
 * no page of any service is opened.
 * ===================================================================== */

if (PART('signin')) {
  const h = await fresh({ over: { jira: SIGNED } });
  const t = await openTab(8);
  const signs = () => h.ops('signin').length;
  const said = (page = t) => J(page, `document.querySelector('#ao-jira > .ac-top > .ac-say')?.textContent ?? null`);
  /** That computer is the one the page is looked at on, or the page cannot know. */
  const ours = async (yes) => {
    h.container = yes ? CONTAINER : null; h.last = 0;
    await waitFor(async () => !!(await api('/api/addons')).body.can_add.find((x) => x.host_id === 'studio')?.here === yes, `the board ${yes ? 'says' : 'no longer says'} that computer is its own`);
  };

  console.log('\nits setup: one press adds it and signs in');
  await pressed(t, '#al-get-jira');
  await setupOpen(t, 'jira');
  eq([await setupDoes(t), await setupParts(t)], [['Adds tools your agents can use without asking', 'Connects to atlassian.com'], ['What it does', 'Floors', 'as-ft']], 'it runs no program and has no fields: what it does is its tools and "Connects to atlassian.com", without "Says it"');
  eq(await setupFoot(t), ['0.5.0', ['Cancel', false], ['Choose a floor', true]], 'with no floor ticked the button is "Choose a floor", as ever');
  await pressed(t, '#as-fl-3');
  await until(t, `!document.querySelector('#as-add').disabled`, 'a floor ticked');
  eq((await setupFoot(t)).at(-1), ['Add and sign in', false], 'with one ticked it is "Add and sign in"');
  await both(t, 'signin-setup', '#set-page');
  if (CONTAINER) {
    await ours(false);
    await reload(t, 8);
    await pressed(t, '#al-get-jira');
    await setupOpen(t, 'jira');
    if (!(await setupFloors(t))[4][1]) await pressed(t, '#as-fl-3');
    await until(t, `document.querySelector('#as-add').textContent === 'Add and sign in on Studio Mac'`, 'the computer is named');
    ok(true, 'where the page does not know that computer to be the one it is looked at on, it is named, since the browser opens there: "Add and sign in on Studio Mac"');
    await both(t, 'signin-setup-another', '#set-page');
    await ours(true);
    await reload(t, 8);
    await pressed(t, '#al-get-jira');
    await setupOpen(t, 'jira');
    if (!(await setupFloors(t))[4][1]) await pressed(t, '#as-fl-3');
    await until(t, `document.querySelector('#as-add').textContent === 'Add and sign in'`, 'and is this one again');
  }
  await pressed(t, '#as-add');
  await setupGone(t);
  await lineIs(t, 'jira', 'Signing in…');
  eq([(await sentBy(t)).at(-1)[1].signin, signs(), await tone(t, 'jira'), await acts(t, 'jira'), await has(t, '#ao-body-jira'), (await rowOf('jira')).signin], [true, 1, '', ['Sign in'], false, { signed_in: false }],
    'one press: added, and its computer asked once to open the page. The card is installed and closed, "Signing in…", muted, with Sign in in its foot');
  await both(t, 'signin-signing-in', '#set-page');
  await pressed(t, '#ao-signin-jira');
  await waitFor(() => signs() === 2, 'pressed during it asks again');
  await lineIs(t, 'jira', 'Signing in…');
  ok(true, 'pressed while the page is open it asks again, for a tab that was closed');
  await h.signEnds('jira', true);
  await lineIs(t, 'jira', 'site-rebuild', 15000);
  eq([await acts(t, 'jira'), await has(t, '#ao-body-jira')], [[], false], 'accepted there, the card turns well by itself');

  console.log('\nsigned in: Account');
  await pressed(t, '#ao-press-jira');
  await until(t, `!!document.querySelector('#ao-body-jira')`, 'opened');
  eq([await bodyParts(t, 'jira'), await J(t, `[document.querySelector('#ao-account-jira').textContent, document.querySelector('#ao-signin-jira').textContent, document.querySelector('#ao-f-jira--account').parentElement === document.querySelector('.ac-two').lastElementChild]`)], [['What it does', 'Floors', 'Account', 'end'], ['Signed in', 'Sign in again', true]], 'the open card has Account where settings would be, "Signed in" and "Sign in again"');
  await both(t, 'signin-signed-in-open', '#set-page');
  await pressed(t, '#ao-signin-jira');
  await waitFor(() => signs() === 3, 'asked');
  await sleep(1200);
  eq([await line(t, 'jira'), await words(t, '#ao-account-jira'), (await rowOf('jira')).state.code], ['site-rebuild', 'Signed in', 'ok'], '"Sign in again": the sign-in it has stays, and the card\'s line does not change meanwhile');
  await h.signEnds('jira', { code: 'unreachable', host: 'auth.atlassian.com' });
  await until(t, `document.querySelector('#ao-jira > .ac-top > .ac-say')?.textContent === "Can't reach auth.atlassian.com. Try again."`, 'how that one went', 15000);
  eq([await line(t, 'jira'), await words(t, '#ao-account-jira')], ['site-rebuild', 'Signed in'], 'one that goes wrong says why on the card, and the sign-in it has still stands');
  await pressed(t, '#ao-rm-jira');
  eq(await words(t, '#ao-ask-jira'), 'Remove Jira and its sign-in?', '"Remove Jira and its sign-in?"');
  await both(t, 'signin-remove', '#ao-jira');
  await pressed(t, '#ao-rm-no-jira');
  await h.says('jira', { code: 'secret_waiting' });
  await lineIs(t, 'jira', "Can't read its saved sign-in", 15000);
  eq([await tone(t, 'jira'), await acts(t, 'jira')], ['', ['Try again']], 'its sign-in cannot be read just now: "Can\'t read its saved sign-in", with Try again');

  console.log('\nnot signed in, and each way a sign-in goes wrong');
  h.signed.jira = false;
  await h.says('jira', null);
  await lineIs(t, 'jira', 'Not signed in', 15000);
  await pressed(t, '#ao-press-jira');
  await until(t, `!document.querySelector('#ao-body-jira')`, 'closed');
  eq([await tone(t, 'jira'), await acts(t, 'jira')], ['warn', ['Sign in']], 'ended at the service: "Not signed in", in caution, with Sign in in the foot');
  await reload(t, 7);
  await sleep(800);
  eq(await has(t, '#ao-list .ao.open'), false, 'and the card does not open by itself: the button is in its foot');
  await both(t, 'signin-not-signed-in', '#set-page');
  const wrong = [];
  const FAULTS = [
    [{ code: 'sign_in_unsupported', host: 'atlassian.com' }, "atlassian.com doesn't allow this sign-in."],
    [{ code: 'site_not_named', host: 'example.com' }, "Stopped. It led to example.com, which Jira doesn't name."],
    [{ code: 'unreachable', host: 'atlassian.com' }, "Can't reach atlassian.com. Try again."],
    [{ code: 'no_browser' }, "Studio Mac couldn't open a browser."],
    [{ code: 'failed' }, "That didn't work. Try again."],
  ];
  for (const [fault, want] of FAULTS) {
    h.signFault = fault;
    await pressed(t, '#ao-signin-jira');
    await until(t, `document.querySelector('#ao-jira > .ac-top > .ac-say')?.textContent === ${JSON.stringify(want)}`, want).catch(async () => { throw new Error(`${fault.code}: the card says ${JSON.stringify(await said())}, wanted ${JSON.stringify(want)}`); });
    wrong.push([await said(), await line(t, 'jira'), await acts(t, 'jira').then((x) => x[0]), await inText(t, '#ao-jira > .ac-top > .ac-say'), (await rowOf('jira')) !== null]);
    await both(t, `signin-wrong-${fault.code}`, '#ao-jira');
  }
  eq(wrong, FAULTS.map(([, w]) => [w, 'Not signed in', 'Sign in', true, true]), 'each cause has its own line on the card, in the text\'s ink, over "Not signed in" and Sign in; the add is not undone');
  await pressed(t, '#set-addons .set-h');
  await until(t, `!document.querySelector('#ao-jira > .ac-top > .ac-say')`, 'gone at the next press');
  await redraws(t);
  eq(await said(), null, 'gone at the next press, and it does not come back with the page\'s next read');
  await pressed(t, '#ao-signin-jira');
  await until(t, `document.querySelector('#ao-jira > .ac-top > .ac-say')?.textContent === "That didn't work. Try again."`, 'said again');
  ok(true, 'the same thing going wrong again is said again');
  h.signFault = null;
  await answerNext(t, '/api\\/addons\\/signin/', 504, refusedAs('addon_host_silent'));
  await pressed(t, '#ao-signin-jira');
  await until(t, `document.querySelector('#ao-unheard-jira')?.textContent === "Studio Mac didn't answer. Try again."`, 'no answer');
  ok(true, 'its computer not answering the press: "Studio Mac didn\'t answer. Try again." (the answer given by the check)');
  await pressed(t, '#ao-signin-jira');
  await lineIs(t, 'jira', 'Signing in…');
  eq(await said(), null, 'pressed again it is "Signing in…", with nothing said');
  await h.signEnds('jira', null);
  await lineIs(t, 'jira', 'Not signed in', 15000);
  eq(await said(), null, 'a no at the service, or the time run out, is "Not signed in" and nothing more');
  if (CONTAINER) {
    await ours(false);
    await until(t, `document.querySelector('#ao-signin-jira')?.textContent === 'Sign in on Studio Mac'`, 'named', 20000);
    await both(t, 'signin-not-signed-in-another', '#ao-jira');
    await pressed(t, '#ao-signin-jira');
    await lineIs(t, 'jira', 'Signing in on Studio Mac…');
    ok(true, 'on another computer than the page\'s, "Sign in on Studio Mac" and "Signing in on Studio Mac…"');
    const nb = await openBrowser();
    await until(nb, `!!document.querySelector('#ao-jira')`, 'the browser');
    await both(nb, 'signin-browser-another', null);
    await nb.close();
    await t.front();
    await h.signEnds('jira', null);
    await ours(true);
  }

  console.log('\nseen through the service: no page would open where the person is');
  const far = await hooked({ base: `${base}/?settings=1&section=addons` }, `${APP_UA};(() => { const f = window.fetch; window.fetch = async function (u, o) { const r = await f.call(this, u, o); if (!/\\/api\\/state/.test(String(u && u.url ? u.url : u)) || !r.ok) return r; const j = await r.json(); j.viewer = { ...(j.viewer ?? {}), remote: true }; return new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } }); }; })()`);
  await until(far, `!!document.querySelector('#ao-ln-jira')`, 'the card');
  eq([await line(far, 'jira'), await acts(far, 'jira')], ['Not signed in', []], 'the board refuses a sign-in there, so none is offered: "Not signed in", and no button (the board\'s word that it is seen so given by the check)');
  await far.close();

  console.log('\nin a view\'s window');
  await api('/api/addons/remove', { id: 'jira' });
  await addFile({ manifest: { ...SIGNED, ...WINDOW }, view: QUIET_VIEW, icon: JIRA_ICON }, { floors: ['site-rebuild'] });
  const w = await hooked({ base: `${base}/addon?id=jira` });
  await w.resize(900, 700);
  await until(w, `document.querySelector('#vw-act')?.textContent === 'Sign in'`, 'the cover', 15000);
  eq(await cover(w), ["Jira isn't signed in.", 'Sign in'], 'its cover: "Jira isn\'t signed in." with Sign in');
  await both(w, 'signin-window-cover');
  const under = [];
  for (const [fault, want] of FAULTS) {
    h.signFault = fault;
    await w.press('#vw-act');
    await until(w, `document.querySelector('#vw-unheard')?.textContent === ${JSON.stringify(want)}`, `the cover: ${want}`, 15000);
    under.push([...await J(w, `(() => { const u = document.querySelector('#vw-unheard'); const b = document.querySelector('#vw-act'); return [u.textContent, u.previousElementSibling === b, u.getBoundingClientRect().top >= b.getBoundingClientRect().bottom, getComputedStyle(u).fontSize, b.disabled]; })()`), await inText(w, '#vw-unheard')]);
    await both(w, `signin-window-wrong-${fault.code}`);
  }
  eq(under, FAULTS.map(([, s]) => [s, true, true, '12px', false, true]), 'a press that goes wrong: each cause\'s own line under the button, at 12 px in the text\'s ink, and Sign in there to press again');
  await w.press('#vw-bar');
  await until(w, `!document.querySelector('#vw-unheard')`, 'the fault gone at the next press');
  await w.evalJs(`dispatchEvent(new Event('focus')); 'ok'`);
  await sleep(1200);
  eq(await has(w, '#vw-unheard'), false, 'gone at the next press, and the window\'s next read does not bring it back');
  await w.press('#vw-act');
  await until(w, `document.querySelector('#vw-unheard')?.textContent === "That didn't work. Try again."`, 'the same fault again is said again', 15000);
  ok(true, 'the same fault again is said again');
  h.signFault = null;
  const n0 = signs();
  await w.press('#vw-act');
  await until(w, `document.querySelector('#vw-signing')?.textContent === 'Signing in…'`, 'signing in', 15000);
  eq([signs() - n0, await cover(w), await has(w, '#vw-unheard')], [1, ["Jira isn't signed in.", null], false], 'pressed, "Signing in…" stands in the button\'s place, with nothing under it');
  await both(w, 'signin-window-signing-in');
  await h.signEnds('jira', true);
  await until(w, `!document.querySelector('#vw-cover') && !!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'the view', 20000);
  ok(true, 'and accepted, the view is there by itself');
  await w.close();

  console.log('\nan update that makes it one that is signed in to');
  await t.front();
  await api('/api/addons/remove', { id: 'jira' });
  const move = async (m) => { LS.index = listIndex(EIGHT, { jira: m }); h.listed.jira = download(m); await relist(); await api('/api/addons/list'); };
  await move(LISTED.jira);
  await addListed('jira', { floors: ['site-rebuild'], settings: { site: 'northwind.atlassian.net', token: TOKEN } });
  await move(SIGNED);
  await reload(t, 7);
  await until(t, `document.querySelector('#ao-update-jira')?.title === 'Update to 0.5.0'`, 'Update', 20000);
  await pressed(t, '#ao-update-jira');
  await setupOpen(t, 'jira');
  eq([await setupDoes(t), (await setupFoot(t)).at(-1)], [['Adds tools your agents can use without asking New', 'Connects to atlassian.com New'], ['Update and sign in', false]], 'one that asks for more: its new site and its tools that will not ask are marked, and the button is "Update and sign in"');
  await both(t, 'signin-update-asks', '#ao-jira');
  const n1 = signs();
  await pressed(t, '#as-add');
  await setupGone(t);
  await lineIs(t, 'jira', 'Signing in…');
  eq([signs() - n1, (await rowOf('jira')).floors, (await rowOf('jira')).settings], [1, ['site-rebuild'], []], 'updated by that press and signing in, its floors kept');
  await api('/api/addons/remove', { id: 'jira' });
  await move(LISTED.jira);
  await addListed('jira', { floors: ['site-rebuild'], settings: { site: 'northwind.atlassian.net', token: TOKEN } });
  await move({ ...SIGNED, server: { ...SIGNED.server, url: 'https://mcp.atlassian.net/v2/mcp', everyday: undefined }, sites: ['atlassian.net'] });
  await reload(t, 7);
  await until(t, `document.querySelector('#ao-update-jira')?.title === 'Update to 0.5.0'`, 'Update', 20000);
  const n2 = signs();
  await pressed(t, '#ao-update-jira');
  await lineIs(t, 'jira', 'Not signed in', 20000);
  eq([signs() - n2, await has(t, '#as'), (await rowOf('jira')).version], [0, false, '0.5.0'], 'one that asks for nothing new goes straight in, opens no browser, and says "Not signed in"');
  await t.close();
}

/* =====================================================================
 * Every foot that has a button, in the browser's dialog at 740, where a
 * card is narrowest beside another one (SPEC 9, no. 8)
 * ===================================================================== */

if (PART('feet')) {
  console.log('\nthe feet at 740, each state that has a button');
  const h = await fresh({ over: { jira: SIGNED } });
  const NOTES = LISTED.notes;
  await addListed('notes', { floors: ['site-rebuild', 'docs-site'], settings: { folder: 'work', key: TOKEN } });
  await addListed('jira', { floors: ['site-rebuild', 'docs-site'] });
  await addFile('trello', { floors: ['site-rebuild', 'docs-site'] });
  await addFile('folder-viewer');
  const b = await openBrowser();
  await until(b, `document.querySelectorAll('#ao-list > .ao').length === 4`, 'four cards', 15000);
  const read = () => b.evalJs(`document.getElementById('refresh-now').click(); 'ok'`);
  const got = [];
  const foot = async (name, id, want, buttons) => {
    await read();
    await lineIs(b, id, want, 20000);
    await until(b, `[...document.querySelectorAll('#ao-ct-${id} button')].map((x) => x.textContent).join() === ${JSON.stringify(buttons.join())}`, `${name}: ${buttons.join(', ')} in its foot`, 20000).catch(async (e) => { throw new Error(`${name}: its foot has ${JSON.stringify(await J(b, `[...document.querySelectorAll('#ao-ct-${id} button')].map((x) => [x.id, x.textContent])`))}, wanted ${JSON.stringify(buttons)}`); });
    await b.evalJs(`document.querySelector('#ao-${id}').scrollIntoView({ block: 'center' })`);
    await settle(b);
    got.push([name, ...await J(b, `(() => { const c = document.querySelector('#ao-${id}'); const r = c.getBoundingClientRect(); const l = document.querySelector('#ao-ln-${id}'); return [c.classList.contains('open'), r.width < 360, [...c.querySelectorAll('.ac-ft *')].every((e) => { const x = e.getBoundingClientRect(); return x.left >= r.left && x.right <= r.right && x.bottom <= r.bottom; }), l.scrollWidth <= l.clientWidth + 1, [...c.querySelectorAll('.ac-ct button')].every((e) => e.scrollWidth <= e.clientWidth + 1)]; })()`)]);
    await both(b, `foot-740-${name}`, `#ao-${id}`);
  };
  eq(await b.evalJs(`document.querySelector('#settings-dlg').offsetWidth`), 740, 'the browser\'s dialog is 740 wide');
  await foot('not-signed-in', 'jira', 'Not signed in', ['Sign in', 'Settings']);
  await pressed(b, '#ao-signin-jira');
  await foot('signing-in', 'jira', 'Signing in…', ['Sign in', 'Settings']);
  await h.signEnds('jira', null);
  if (CONTAINER) {
    const ours = async (yes) => { h.container = yes ? CONTAINER : null; h.last = 0; await waitFor(async () => !!(await api('/api/addons')).body.can_add.find((x) => x.host_id === 'studio')?.here === yes, 'whose computer it is'); };
    await ours(false);
    await foot('not-signed-in-another', 'jira', 'Not signed in', ['Sign in on Studio Mac', 'Settings']);
    await pressed(b, '#ao-signin-jira');
    await foot('signing-in-another', 'jira', 'Signing in on Studio Mac…', ['Sign in on Studio Mac', 'Settings']);
    await h.signEnds('jira', null);
    await ours(true);
  }
  await h.says('notes', { code: 'secret_waiting', field: 'key' });
  await foot('secret-waiting', 'notes', "Can't read its saved Key", ['Try again', 'Settings']);
  await h.says('notes', { code: 'not_answering', said: 'Error: exit 1' });
  await foot('not-answering', 'notes', "Isn't answering", ['Try again', 'Settings']);
  LS.index = listIndex(EIGHT, { jira: SIGNED, notes: { ...NOTES, version: '1.0.1' } }); await relist(); await api('/api/addons/list');
  await foot('not-answering-and-update', 'notes', "Isn't answering", ['Try again', 'Update', 'Settings']);
  await h.says('notes', null);
  await foot('update', 'notes', 'Update available', ['Update', 'Settings']);
  await h.says('notes', { code: 'missing' });
  await foot('missing', 'notes', 'Its files are missing', ['Add again…', 'Settings']);
  await h.says('trello', { code: 'missing' });
  await foot('missing-from-a-file', 'trello', 'Its files are missing', ['Add again…', 'Settings']);
  await h.says('trello', null); await h.says('notes', null);
  const man = db.prepare(`SELECT manifest FROM addons WHERE id = 'trello'`).get().manifest;
  db.prepare(`UPDATE addons SET manifest = ? WHERE id = 'trello'`).run(JSON.stringify({ ...JSON.parse(man), compatibility: { orchestratinator: '>=9.1.0' } }));
  await foot('needs-board', 'trello', 'Needs Orchestratinator 9.1', ['Check for updates', 'Settings']);
  db.prepare(`UPDATE addons SET manifest = ? WHERE id = 'trello'`).run(man);
  if (CONTAINER) {
    h.addons = 0; h.last = 0;
    await foot('host-old', 'trello', 'Studio Mac needs an update', ['Check for updates', 'Settings']);
    h.addons = 1; h.last = 0;
    await waitFor(async () => (await api('/api/addons')).body?.can_add?.some((x) => x.host_id === 'studio'), 'Studio Mac can take an add-on again');
  }
  eq(got, got.map(([n]) => [n, false, true, true, true, true]), `closed, beside another, each holds its line and its buttons whole: ${got.map(([n]) => n).join(', ')}`);
  await b.close();
}

/* =====================================================================
 * What a press does, as an outside review found it on 0.20.4 (0.20.5): a
 * box pressed while a line stands, a double press on Remove, a list that
 * never answers, and an author's address that is not https.
 * ===================================================================== */

if (PART('press')) {
  console.log('\na press while something is said, and one press too many');
  await fresh();
  await addFile('trello', { floors: ['site-rebuild', 'docs-site'] });
  const b = await openBrowser();
  await until(b, `!!document.querySelector('#ao-trello')`, 'its card', 15000);
  const on = async () => [await b.evalJs(`document.querySelector('#ao-sw-trello').checked`), (await rowOf('trello')).on];
  await answerNext(b, '/api\\/addons\\/set/', 500, {});
  await b.press('#ao-sw-trello');
  await noteIs(b, 'trello', null, 'Not saved. Try again.');
  await b.press('#ao-sw-trello');
  await waitFor(async () => (await rowOf('trello')).on === false, 'the board has it off', 5000).catch(() => {});
  await until(b, `!document.querySelector('#ao-note-trello')`, 'the line is gone').catch(() => {});
  eq([await on(), await has(b, '#ao-note-trello')], [[false, false], false], 'the switch pressed again after "Not saved. Try again." does what it says: it is off, on the board too, and the line is gone');
  await b.press('#ao-sw-trello');
  await waitFor(async () => (await rowOf('trello')).on === true, 'on again', 5000).catch(() => {});
  if (!(await has(b, '#ao-body-trello'))) await pressed(b, '#ao-press-trello');
  await answerNext(b, '/api\\/addons\\/set/', 500, {});
  await b.press('#ao-sw-trello');
  await noteIs(b, 'trello', null, 'Not saved. Try again.');
  await pressed(b, '#ao-fl-trello input[data-floor="mobile-app"]');
  await waitFor(async () => (await rowOf('trello')).floors.length === 3, 'the board has the floor', 5000).catch(() => {});
  eq([(await rowOf('trello')).floors.slice().sort(), await b.evalJs(`document.querySelector('#ao-fl-trello input[data-floor="mobile-app"]').checked`)], [['docs-site', 'mobile-app', 'site-rebuild'], true], 'and so does a floor\'s box, pressed while another line stands');

  // The same by the floor's name beside the box, and a line put away by a box that is not an add-on's.
  await answerNext(b, '/api\\/addons\\/set/', 500, {});
  await b.press('#ao-sw-trello');
  await noteIs(b, 'trello', null, 'Not saved. Try again.');
  await b.evalJs(`document.querySelector('#ao-fl-trello input[data-floor="mobile-app"]').closest('label').scrollIntoView({ block: 'center' })`);
  await settle(b);
  const words = await J(b, `(() => { const l = document.querySelector('#ao-fl-trello input[data-floor="mobile-app"]').closest('label'); const r = document.createRange(); r.selectNodeContents(l); const i = l.querySelector('input').getBoundingClientRect(); const q = r.getBoundingClientRect(); return [(i.right + q.right) / 2, (q.top + q.bottom) / 2]; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await b.cmd('Input.dispatchMouseEvent', { type, x: words[0], y: words[1], button: 'left', clickCount: 1 });
  await waitFor(async () => (await rowOf('trello')).floors.length === 2, 'the board has it off that floor', 5000).catch(() => {});
  eq([(await rowOf('trello')).floors.slice().sort(), await has(b, '#ao-note-trello')], [['docs-site', 'site-rebuild'], false], 'and so does a press on a floor\'s name, beside its box');
  await answerNext(b, '/api\\/addons\\/set/', 500, {});
  await b.press('#ao-sw-trello');
  await noteIs(b, 'trello', null, 'Not saved. Try again.');
  const was = await b.evalJs(`document.querySelector('#autorefresh').checked`);
  await pressed(b, '#autorefresh');
  await until(b, `!document.querySelector('#ao-note-trello')`, 'the line is gone', 4000).catch(() => {});
  eq([await has(b, '#ao-note-trello'), await b.evalJs(`document.querySelector('#autorefresh').checked`) !== was], [false, true], 'and a press on a box that is not an add-on\'s puts the line away and is taken');
  await pressed(b, '#autorefresh');

  // A change whose answer never comes: a computer that slept between the two, a hop that lost it. The page's own limit is 60 s, here 1.5 s.
  await b.evalJs(`(() => { const t = AbortSignal.timeout; AbortSignal.timeout = (ms) => { window.__limit = ms; return t.call(AbortSignal, ms >= 60000 ? 1500 : ms); }; window.__fetch = window.fetch; window.fetch = function (u, o) { return /api\\/addons\\/set/.test(String(u)) ? new Promise((yes, no) => { o?.signal?.addEventListener('abort', () => no(o.signal.reason)); }) : window.__fetch.call(this, u, o); }; window.__unhang = () => { AbortSignal.timeout = t; window.fetch = window.__fetch; }; return 'ok'; })()`);
  await b.press('#ao-sw-trello');
  await noteIs(b, 'trello', null, 'Not saved. Try again.', 8000).catch(() => {});
  eq([await text(b, '#ao-note-trello'), await b.evalJs(`document.querySelector('#ao-sw-trello').checked`), (await rowOf('trello')).on], ['Not saved. Try again.', true, true], 'a change that is never answered is given up after a minute: "Not saved. Try again.", and the switch is back where the board has it');
  await b.evalJs(`window.__unhang(); 'ok'`);

  // Remove, pressed twice as a double press is: Confirm is drawn where it was.
  await b.evalJs(`document.querySelector('#ao-rm-trello').scrollIntoView({ block: 'center' })`);
  await settle(b);
  const under = await J(b, `(() => { const q = document.querySelector('#ao-rm-trello').getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`);
  const twice = await b.evalJs(`(() => { const at = () => document.elementFromPoint(${under[0]}, ${under[1]}); at().click(); const second = at(); second.click(); return second.id; })()`);
  await sleep(1200);
  eq([twice, (await rowOf('trello')) !== null, await text(b, '#ao-ask-trello')], ['ao-rm-yes-trello', true, 'Remove Trello?'], 'Remove pressed twice at once removes nothing: Confirm stands under the pointer, and the question is asked');
  await pressed(b, '#ao-rm-yes-trello');
  await waitFor(async () => (await rowOf('trello')) === null, 'removed', 10000);
  ok(true, 'and a press on Confirm after that removes it');

  // An author's address is a link only when it is https (Jira OR-33): the board refuses another, and this page does not rest on it.
  await addFile('jira', { floors: ['site-rebuild'] });
  const man = JSON.parse(db.prepare(`SELECT manifest FROM addons WHERE id = 'jira'`).get().manifest);
  const links = [];
  for (const url of ['https://example.com/dana', 'http://example.com/dana', 'javascript:alert(1)', 'nonsense']) {
    db.prepare(`UPDATE addons SET manifest = ? WHERE id = 'jira'`).run(JSON.stringify({ ...man, author: { ...man.author, url } }));
    const c = await openBrowser();
    await until(c, `!!document.querySelector('#ao-jira')`, 'the card', 15000);
    if (!(await has(c, '#ao-body-jira'))) await pressed(c, '#ao-press-jira');
    await until(c, `!!document.querySelector('#ao-body-jira')`, 'open');
    links.push([await text(c, '#ao-jira .ac-by'), await c.evalJs(`document.querySelector('#ao-jira-by')?.getAttribute('href') ?? null`)]);
    await c.close();
  }
  eq(links, [['by Dana Reyes', 'https://example.com/dana'], ['by Dana Reyes', null], ['by Dana Reyes', null], ['by Dana Reyes', null]], 'an author\'s https address is a link; http, javascript: and one that is no address are the name alone');

  // The list's read never settles (it ends only when the page itself gives it up).
  const hang = await b.beforeLoad(`(() => { const f = window.fetch; window.fetch = function (u, o) { if (/api\\/addons\\/list/.test(String(u && u.url ? u.url : u))) return new Promise((yes, no) => { o?.signal?.addEventListener('abort', () => no(o.signal.reason)); }); return f.call(this, u, o); }; })()`);
  await reload(b);
  await b.cmd('Page.removeScriptToEvaluateOnNewDocument', { identifier: hang });
  await until(b, `!!document.querySelector('#al-state')`, 'the list is being read');
  const wait = await listState(b);
  await until(b, `!!document.querySelector('#al-state[data-state="unreachable"]')`, 'given up', 24000).catch(() => {});
  eq([wait[0] !== 'unreachable', await listState(b)], [true, ['unreachable', "Can't reach the list.", 'Try again', false]], 'a list that never answers is not waited for past 15 s: "Can\'t reach the list." with Try again, as for any it cannot reach');
  await b.close();
}

/* =====================================================================
 * The window itself, while what it was opened on changes (0.20.5): its
 * floors, its files, the add-on taken away, a board that does not answer;
 * and the bar's question.
 * ===================================================================== */

if (PART('window')) {
  console.log('\nthe window, while its add-on changes under it');
  await fresh();
  // It says back all it is told, and does what the check tells it: at once, or on its next press.
  const TELLER = (word) => `<meta charset="utf-8"><body style="margin:0"><button id="b" style="width:100vw;height:100vh">${word}</button><script>
const say = (m) => parent.postMessage({ orch: 1, ...m }, '*'); let next = [];
b.onclick = () => { for (const m of next) setTimeout(() => say(m), m.at || 0); next = []; };
addEventListener('message', (e) => { const m = e.data; if (!m || m.orch !== 1) return; if (m.now) m.now.forEach(say); else if (m.press) next = m.press; else say({ type: 'told', word: '${word}', told: m }); });
say({ type: 'ready', api: 1 });
</script>`;
  const TOLD = `window.__told = []; addEventListener('message', (e) => { if (e.data?.type === 'told') window.__told.push(e.data); });
(() => { const f = window.fetch; window.__calls = []; window.__hang = null; window.__hung = 0;
  window.fetch = function (u, o) { const s = String(u && u.url ? u.url : u); if (/addons\\/call$/.test(s)) window.__calls.push(JSON.parse(o.body).floor ?? null);
    if (window.__hang && new RegExp(window.__hang).test(s)) { window.__hang = null; window.__hung++; return new Promise((_, no) => o?.signal?.addEventListener('abort', () => no(new DOMException('stopped', 'TimeoutError')))); }
    return f.call(this, u, o); }; })()`;
  const PANES = (view) => ({ manifest: { manifest_version: 1, id: 'panes', name: 'Panes', version: '1.0.0', description: 'Shows a floor.', author: { name: 'APPideas' }, server: { type: 'node', entry_point: 'connector.js', tools: ['hold'] }, view: { entry_point: 'view.html', scope: 'floor' } }, view });
  const give = async (what, more = {}) => {
    const files = Object.fromEntries(Object.entries(filesOf(what)).map(([n, t]) => [n, Buffer.from(t).toString('base64')]));
    const f = await api(`/api/addons/file${more.again ? '?again=panes' : ''}`, { files });
    const ad = await api('/api/addons/add', { host_id: 'studio', file: f.body.file, floors: ['docs-site', 'site-rebuild'], ...more });
    if (ad.status !== 200) throw new Error(`Panes was not added: ${JSON.stringify([f.body, ad.body])}`);
  };
  await give(PANES(TELLER('one')));
  const w = await hooked({ base: `${base}/addon?id=panes` }, TOLD);
  const shown = (p = w) => until(p, `!!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under') && window.__told.length > 0`, 'the view is shown', 20000);
  const view = (m) => w.evalJs(`document.querySelector('#vw-frame').contentWindow.postMessage(${JSON.stringify({ orch: 1, ...m })}, '*'); 'ok'`);
  const picker = () => J(w, `[[...document.querySelectorAll('#vw-floor option')].map((o) => o.textContent), document.querySelector('#vw-floor')?.value ?? null, document.title]`);
  const by = (cond, ms) => w.waitFor(cond, { timeout: ms }).then(() => true, () => false);
  await w.resize(900, 700);
  await shown();

  // Its floors.
  await w.evalJs(`(() => { const s = document.querySelector('#vw-floor'); s.focus(); s.value = 'site-rebuild'; s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok'; })()`);
  await sleep(300);
  eq([await picker(), await w.evalJs(`document.activeElement?.id ?? null`)], [[['docs-site', 'site-rebuild'], 'site-rebuild', 'Panes · site-rebuild'], 'vw-floor'], 'a floor chosen, the keyboard stays on the picker');
  const floors = (f) => api('/api/addons/set', { id: 'panes', floors: f });
  await w.evalJs(`window.__told = []; 'ok'`);
  await floors(['data-pipeline', 'docs-site']);
  await forward(w);
  await by(`[...document.querySelectorAll('#vw-floor option')].some((o) => o.textContent === 'data-pipeline')`, 4000);
  const FL = [{ id: 'data-pipeline', name: 'data-pipeline' }, { id: 'docs-site', name: 'docs-site' }];
  const toldFloor = await J(w, `window.__told.map((x) => x.told).filter((m) => m.type === 'floor')`);
  await view({ now: [{ type: 'call', id: 'c1', tool: 'hold', arguments: {} }] });
  await by(`window.__calls.length > 0`, 3000);
  const now = await picker();
  eq([[...now[0]].sort(), now[1] === toldFloor[0]?.floor, FL.some((f) => f.id === now[1]), toldFloor.length, [...(toldFloor[0]?.floors ?? [])].sort((a, b) => (a.id < b.id ? -1 : 1)), await J(w, 'window.__calls.at(-1)')], [['data-pipeline', 'docs-site'], true, true, 1, FL, now[1]],
    'its floors changed in Settings: the picker has the new ones, the floor it stood on is gone and another is shown, the view is told once, and its next call is for that floor');
  await floors([now[1]]);
  await forward(w);
  await by(`!document.querySelector('#vw-floor')`, 4000);
  eq([await has(w, '#vw-floor'), await w.evalJs('document.title')], [false, `Panes · ${now[1]}`], 'and with one floor left there is nothing to pick');

  // The question in the bar.
  const LONG = 'accounts.google.com.signin-oauth-v2-identifier-continue-to-your-account.evil-elsewhere.example';
  await view({ press: [{ type: 'open', url: `https://${LONG}/` }] });
  await w.press({ x: 450, y: 400 });
  await until(w, `!!document.querySelector('#vw-ask')`, 'the bar asks');
  await w.resize(360, 700);
  await sleep(300);
  eq(await J(w, `(() => { const q = document.querySelector('#vw-ask'); const bar = document.querySelector('#vw-bar').getBoundingClientRect(); const t = document.createRange(); t.selectNodeContents(q); const r = t.getBoundingClientRect(); const box = q.getBoundingClientRect();
    return [q.textContent, r.right <= box.right + 1 && box.right <= innerWidth, r.top >= bar.top && r.bottom <= bar.bottom, [...document.querySelectorAll('#vw-bar button')].every((b) => { const x = b.getBoundingClientRect(); return x.right <= innerWidth && x.bottom <= bar.bottom && x.width > 30; }), document.querySelector('#vw-frame').getBoundingClientRect().top === bar.bottom, document.documentElement.scrollWidth <= innerWidth]; })()`),
  [`Open ${LONG}?`, true, true, true, true, true], 'a long host is there to its end in a window 360 wide, with both buttons, and the view under it');
  await both(w, 'window-asks-long', '#vw-bar');
  await w.resize(900, 700);
  await sleep(5500);
  await view({ press: [{ type: 'open', url: 'https://second.test/' }] });
  await w.press({ x: 450, y: 400 });
  await sleep(500);
  eq(await text(w, '#vw-ask'), `Open ${LONG}?`, 'while it stands no other link takes its place, on a new press either');
  await w.evalJs(`window.__again = setInterval(() => document.querySelector('#vw-frame')?.contentWindow.postMessage({ orch: 1, now: [{ type: 'open', url: 'https://third.test/' }] }, '*'), 200); 'ok'`);
  await w.press('#vw-ask-no');
  await sleep(2500);
  eq(await has(w, '#vw-ask'), false, 'and answered, it is not asked again by a view that goes on sending');
  await w.evalJs(`clearInterval(window.__again); 'ok'`);

  // The same version with another view in it: an author's folder, added again.
  await w.evalJs(`window.__told = []; 'ok'`);
  await give(PANES(TELLER('two')), { again: true });
  await forward(w);
  await by(`window.__told.some((x) => x.word === 'two')`, 5000);
  eq([await J(w, `[...new Set(window.__told.filter((x) => x.told.type === 'init').map((x) => x.word))]`), await w.evalJs(`document.querySelectorAll('#vw-frame').length`)], [['two'], 1], 'added again at the same version, the new view is the one that runs');

  // A board that takes a request and never answers it.
  await shown().catch(() => {});
  await w.evalJs(`window.__hang = 'api/addons$'; 'ok'`);
  await forward(w);
  await by(`window.__hung === 1`, 3000);
  await api('/api/addons/set', { id: 'panes', on: false });
  eq([await by(`document.querySelector('#vw-cover .lw-empty-title')?.textContent === 'Panes is off.'`, 20000), await has(w, '#vw-frame')], [true, false], 'one read of the board that never ends does not keep the window from learning that its add-on was turned off');
  await w.evalJs(`window.__hang = 'addons/view'; 'ok'`);
  await api('/api/addons/set', { id: 'panes', on: true });
  await forward(w);
  await by(`window.__hung === 2`, 8000);
  eq([await by(`!!document.querySelector('#vw-cover')`, 13000), await cover(w), await has(w, '#vw-wait')], [true, ["Panes isn't answering.", 'Reload'], false], 'nor does a view that never comes leave it turning: it isn\'t answering, with Reload');
  if (await has(w, '#vw-act')) await w.press('#vw-act');
  ok(await by(`!document.querySelector('#vw-cover') && document.querySelector('#vw-frame')?.classList.contains('under') === false`, 8000), 'which brings it');

  // Taken away, in a window its page may not close.
  const kept = await hooked({ base: `${base}/health` }, TOLD);
  await kept.goto(`${base}/addon?id=panes`);
  await shown(kept);
  await kept.evalJs(`window.close = () => {}; 'ok'`); // as in a window opened by its address
  await w.close();
  await api('/api/addons/remove', { id: 'panes' });
  await forward(kept);
  await kept.waitFor(`!document.querySelector('#vw-frame')`, { timeout: 5000 }).catch(() => {});
  eq([await has(kept, '#vw-frame'), await cover(kept)], [false, ['Panes is off.', 'Open Settings']], 'removed, its view is taken away and the window says it is off');
  await give(PANES(TELLER('three')));
  await forward(kept);
  eq([await kept.waitFor(`document.querySelector('#vw-frame')?.classList.contains('under') === false`, { timeout: 8000 }).then(() => true, () => false), await has(kept, '#vw-cover')], [true, false], 'and added once more, it is back');
  await kept.close();
  const none = await hooked({ base: `${base}/addon?id=nobody` }, `window.close = () => {}`);
  await sleep(1500);
  eq([await cover(none), await has(none, '#vw-frame')], [['nobody is off.', 'Open Settings'], false], 'an address with no such add-on says the same, and is not a blank page');
  await none.close();
}

/* =====================================================================
 * A file a view saves (message API, `save`). Read off the disk, as the
 * browser wrote it. The same rows in WebKit and Firefox, with more names:
 * check-addon-browsers.mjs.
 * ===================================================================== */

if (PART('save')) {
  console.log('\na view\'s file: `save`');
  const h = await fresh();
  // The whole window is one button. The view sends what the check gave it: at once, on a press, or over and over.
  const SAVER = `<meta charset="utf-8"><body style="margin:0"><button id="b" style="width:100vw;height:100vh">save</button><script>
const say = (m) => parent.postMessage({ orch: 1, ...m }, '*');
const send = (l) => l.forEach((m) => setTimeout(() => say({ type: 'save', mime: 'text/csv', text: 'a', ...m, ...(m.big ? { text: 'x'.repeat(m.big) } : {}) }), m.at || 0));
let next = []; b.onclick = () => { send(next); next = []; };
addEventListener('message', (e) => { const m = e.data; if (!m || m.orch !== 1) return; if (m.now) send(m.now); if (m.press) next = m.press; if (m.every) self.t = setInterval(() => send(m.every), 200); if (m.stop) clearInterval(self.t); });
say({ type: 'ready', api: 1 });
</script>`;
  await addFile({ manifest: { manifest_version: 1, id: 'saver', name: 'Hours: all', version: '1.0.0', description: 'Saves a file.', author: { name: 'APPideas' }, view: { entry_point: 'view.html', scope: 'board' } }, view: SAVER });
  const w = await hooked({ base: `${base}/addon?id=saver` });
  await w.resize(900, 700);
  const dir = mkdtempSync(join(tmpdir(), 'check-addons-saved.')); // join: Chrome on Windows saves nothing into a path with a / in it
  const set = await w.cmd('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
  if (set.error) throw new Error(`the browser takes no downloads: ${set.error.message}`);
  await until(w, `!!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'the view is shown');
  const tell = (m) => w.evalJs(`document.querySelector('#vw-frame').contentWindow.postMessage(${JSON.stringify({ orch: 1, ...m })}, '*'); 'ok'`);
  // Not `downloads.html`: Chrome fetches parts of itself in a new profile, and they land in this folder too (a 33 MB language model, 2026-12-26).
  const files = () => readdirSync(dir).filter((n) => !/\.crdownload$|^\.|\.tmp$|^downloads( \(\d+\))?\.html/.test(n)).sort();
  /** What a press brings: the files there once `ms` have gone by, waited for up to 8 s more while fewer than `n` came; the folder is empty again after. */
  const onPress = async (press, ms = 700, n = 0) => {
    await tell({ press });
    await sleep(60);
    await w.press({ x: 450, y: 400 });
    await sleep(ms);
    for (const end = Date.now() + 8000; files().length < n && Date.now() < end;) await sleep(60);
    const got = files().map((f) => [f, readFileSync(`${dir}/${f}`)]);
    for (const [f] of got) rmSync(`${dir}/${f}`);
    return got;
  };
  const names = (got) => got.map(([n]) => n);

  const CSV = '\ufeffagent,note\r\nZoë,"a, ""b"" 😀"\r\n';
  eq(await w.evalJs('navigator.userActivation.isActive'), false, '(no press is fresh in the window)');
  await tell({ now: [{ name: 'no-press.csv' }] });
  await sleep(900);
  eq(files(), [], 'with no press nothing is saved');
  const one = await onPress([{ name: 'Time log.csv', text: CSV }], 700, 1);
  eq([names(one), one[0]?.[1].equals(Buffer.from(CSV))], [['Time log.csv'], true], 'on a press, one file, byte for byte what the view sent');
  eq([await w.evalJs('location.pathname + location.search'), await has(w, '#vw-cover'), await has(w, '#vw-frame')], ['/addon?id=saver', false, true], 'and the window and its view are as they were');

  await sleep(600);
  eq(names(await onPress([{ name: 'page.html', mime: 'text/html' }, { name: 'list.csv', mime: ['text/csv'] }, { name: 'no-type.csv', mime: null }])), [], 'a type that is not one of the three is not saved');
  eq(names(await onPress([{ name: 'number.csv', text: 7 }, { name: 'big.csv', big: 4 * 1024 * 1024 + 1 }], 1000)), [], 'nor is what is not text, nor more than 4 MB');
  const full = await onPress([{ name: 'page.html', mime: 'text/html' }, { name: 'big.csv', big: 4 * 1024 * 1024 + 1 }, { name: 'full.csv', big: 4 * 1024 * 1024 }], 1500, 1);
  eq(full.map(([n, b]) => [n, b.length]), [['full.csv', 4 * 1024 * 1024]], '4 MB is, and one that was refused before it does not use up its press');

  await sleep(400);
  await sleep(5500); // the presses above that brought nothing are too old to count
  // Every 400 ms until past the 5 s a browser calls one press fresh (Jira OR-138: it was a file a second).
  eq(names(await onPress(Array.from({ length: 16 }, (_, k) => ({ name: `s${k}.csv`, at: k * 400 })), 7500, 1)), ['s0.csv'], 'one press is one file, however long the view goes on asking');
  eq([...names(await onPress([{ name: 'first.csv' }], 1200, 1)), ...names(await onPress([{ name: 'second.csv' }], 400, 1))], ['first.csv', 'second.csv'], 'and the next press, with the last one still fresh, is the next file');

  const NAMED_AS = [
    [{ name: '../../up.csv' }, 'up.csv'], [{ name: 'a/b\\c.csv' }, 'a b c.csv'], [{ name: 'run.command' }, 'run.command.csv'], [{ name: 'gpj\u202Egnp\u0007.csv' }, 'gpjgnp.csv'],
    [{ name: '😀'.repeat(100) }, `${'😀'.repeat(30)}.csv`], [{ name: ' . ' }, 'Hours all.csv'], [{ name: 'CON.json', mime: 'application/json' }, '_CON.json'], [{ name: 'notes', mime: 'text/plain' }, 'notes.txt'],
    [{ name: '10:30 "a|b"\u200B.csv' }, '10 30 a b.csv'], [{ name: 'LPT².csv' }, '_LPT².csv'],
    [{ name: 'con .old.csv' }, '_con .old.csv'],
  ];
  const as = [];
  // A press each, and its second after it.
  for (const [m] of NAMED_AS) { await sleep(700); as.push(...names(await onPress([m], 400, 1))); }
  eq(as.sort(), NAMED_AS.map(([, n]) => n).sort(), 'the name is a plain one with its type\'s ending: no path, nothing Windows takes in no name, no character that is not seen, no dot in front, 120 bytes, none that Windows keeps for itself, the add-on\'s name when nothing is left');

  // The press is in the view, and the cover comes while it is fresh and has brought nothing.
  await sleep(700);
  await w.press({ x: 450, y: 400 });
  await h.says('saver', { code: 'not_answering' });
  await forward(w);
  await coverIs(w, 'Hours: all isn\'t answering.');
  await tell({ every: [{ name: 'covered.csv' }, { type: 'open', url: 'https://covered.test/' }] });
  await sleep(500);
  eq([await w.evalJs('navigator.userActivation.isActive'), files(), await has(w, '#vw-ask')], [true, [], false], 'under a cover nothing is saved and no link is asked about, though a press in the view is still fresh');
  await tell({ stop: true });
  await h.says('saver', null);
  await w.close();
  rmSync(dir, { recursive: true, force: true });
}

/* =====================================================================
 * What a view reads and keeps (message API, `read`, `store`, and `can` in
 * init). The page is what is read here: what it asks of the board, and what
 * the view is told. First by a stand-in for the board's two routes, in the
 * page (BOARD_HALF), by the word each request carries: it can be slow, away
 * and silent. Then by the board itself.
 * ===================================================================== */

if (PART('reads')) {
  console.log('\nwhat a view reads and keeps: `can`, `read`, `store`');
  const h = await fresh();
  const KEEPER = `<meta charset="utf-8"><script>
const say = (m) => parent.postMessage({ orch: 1, ...m }, '*');
addEventListener('message', (e) => { const m = e.data; if (!m || m.orch !== 1) return; if (m.ask) for (const a of m.ask) say(a.key === 'no-json' ? { ...a, value: 10n } : a.big ? { ...a, value: 'x'.repeat(a.big) } : a); else say({ type: 'told', told: m }); });
say({ type: 'ready', api: 1 });
</script>`;
  const ROWS = [{ id: 4, floor: 'site-rebuild', floor_name: 'site-rebuild', agent: 'dev', kind: 'working', start: '2026-12-20T09:00:00.000Z', end: null, cut: false }];
  const CODES = ['not_granted', 'off', 'bad_range', 'store_full', 'bad_request'];
  const TOLD = `window.__told = []; window.__toldAt = {}; addEventListener('message', (e) => { if (e.data?.type === 'told') { window.__told.push(e.data.told); window.__toldAt[e.data.told.id] = performance.now(); } })`;
  const BOARD_HALF = `${TOLD};(() => { const f = window.fetch; window.__half = []; window.__halfAt = []; window.__go = [];
  const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  window.fetch = async function (u, o) { const s = String(u && u.url ? u.url : u);
    if (/api\\/addons$/.test(s)) { const r = await f.call(this, u, o); const j = await r.json(); for (const a of j.addons ?? []) { if (window.__can) a.can = window.__can; else delete a.can; } return answer(r.status, j); }
    if (!/api\\/addons\\/(read|store)\\b/.test(s)) return f.call(this, u, o);
    const body = o?.body ? JSON.parse(o.body) : null; window.__half.push([o?.method ?? 'GET', s, body]); window.__halfAt.push(performance.now());
    const word = body ? body.key : new URLSearchParams(s.split('?')[1]).get('from');
    if (${JSON.stringify(CODES)}.includes(word)) return answer(409, { error: word, code: word });
    if (word === 'other') return answer(500, { error: 'Something of the board.', code: 'of_its_own' });
    if (word === 'large') return new Response('<html>too large</html>', { status: 413 });
    if (word === 'away') throw new TypeError('Failed to fetch');
    if (word === 'never') return new Promise((_, no) => o.signal?.addEventListener('abort', () => no(new DOMException('stopped', 'AbortError'))));
    if (word === 'hold') await new Promise((go) => window.__go.push(go));
    if (!body) return answer(200, { rows: ${JSON.stringify(ROWS)}, next: 4 });
    return answer(200, body.op === 'get' ? (word === 'none' ? { value: null } : { value: { days: 7 } }) : body.op === 'keys' ? { keys: ['days'] } : { ok: true }); }; })()`;
  await addFile({ manifest: { manifest_version: 1, id: 'keeper', name: 'Keeper', version: '1.0.0', description: 'Reads and keeps.', author: { name: 'APPideas' }, server: { type: 'node', entry_point: 'connector.js', tools: ['hold'] }, view: { entry_point: 'view.html', scope: 'floor' } }, view: KEEPER }, { floors: ['docs-site', 'site-rebuild'] });
  const CAN = ['read.work', 'store', 'save'];
  const w = await hooked({ base: `${base}/addon?id=keeper` }, BOARD_HALF, `window.__can = ${JSON.stringify(CAN)}`);
  const w2 = await hooked({ base: `${base}/addon?id=keeper` }, BOARD_HALF);
  const toldInit = async (p) => { await until(p, `window.__told.some((m) => m.type === 'init')`, 'the view is told init'); return J(p, `window.__told.find((m) => m.type === 'init').can ?? null`); };
  eq(await toldInit(w), CAN, 'init carries `can`, as the add-on\'s row has it');
  eq(await toldInit(w2), [], 'and an empty one from a board whose row has none');
  /** The view sends these; what the board was asked meanwhile, and what the view was answered, by id. */
  const give = (p, ask) => p.evalJs(`document.querySelector('#vw-frame').contentWindow.postMessage(${JSON.stringify({ orch: 1, ask })}, '*'); 'ok'`);
  const answered = async (p, ids) => { await until(p, `${JSON.stringify(ids)}.every((id) => window.__told.some((m) => m.id === id))`, `the view is answered: ${ids}`, 25000); return J(p, `${JSON.stringify(ids)}.map((id) => window.__told.filter((m) => m.id === id))`).then((l) => l.map((x) => (x.length === 1 ? x[0] : x))); };
  const halfFrom = (p, n) => J(p, `window.__half.slice(${n})`);
  // Never answered, in the second window, while the rows below go on: read at the end.
  await give(w2, [{ type: 'read', id: 'slow', what: 'work', from: 'never', to: 'x' }, { type: 'store', id: 'slow-too', op: 'get', key: 'never' }]);

  const good = (id, structured) => ({ orch: 1, type: 'result', id, ok: true, content: [], structured });
  const bad = (id, code, message = null) => ({ orch: 1, type: 'result', id, ok: false, code, message });
  const FROM = '2026-12-20T00:00:00.000Z'; const TO = '2026-12-27T00:00:00+01:00';
  await give(w, [{ type: 'read', id: 'r1', addon: 'jira', what: 'work', from: FROM, to: TO, floor: 'site-rebuild', cursor: 12 }]);
  eq(await answered(w, ['r1']), [good('r1', { rows: ROWS, next: 4 })], 'a `read` is answered by `result`, with the board\'s rows and where the next page starts');
  const [[method, to]] = await halfFrom(w, 0);
  eq([method, to.split('?')[0], [...new URLSearchParams(to.split('?')[1])]], ['GET', './api/addons/read', [['id', 'keeper'], ['what', 'work'], ['from', FROM], ['to', TO], ['floor', 'site-rebuild'], ['cursor', '12']]], 'the page asks for it: this window\'s add-on whatever the view called itself, and each field as it was given');
  await give(w, [{ type: 'read', id: 'r2', what: 'work', from: FROM, to: TO, cursor: null }]);
  await answered(w, ['r2']);
  eq([...new URLSearchParams((await halfFrom(w, 1))[0][1].split('?')[1]).keys()], ['id', 'what', 'from', 'to'], 'with no floor none is asked for, though the picker is on one, and a first page has no cursor');

  let n = (await halfFrom(w, 0)).length;
  await give(w, [{ type: 'store', id: 's1', addon: 'jira', op: 'set', key: 'days', value: { days: 7 } }]);
  await answered(w, ['s1']);
  await give(w, [{ type: 'store', id: 's2', op: 'get', key: 'days' }]);
  await answered(w, ['s2']);
  await give(w, [{ type: 'store', id: 's3', op: 'get', key: 'none' }]);
  await answered(w, ['s3']);
  await give(w, [{ type: 'store', id: 's4', op: 'keys' }]);
  await answered(w, ['s4']);
  await give(w, [{ type: 'store', id: 's5', op: 'delete', key: 'days' }]);
  eq(await answered(w, ['s1', 's2', 's3', 's4', 's5']), [good('s1', null), good('s2', { value: { days: 7 } }), good('s3', { value: null }), good('s4', { keys: ['days'] }), good('s5', null)], 'a `store` is answered by `result`: null for set and delete, { value } for get (null when there is none), { keys } for keys');
  eq(await halfFrom(w, n), [['set', 'days', { days: 7 }], ['get', 'days'], ['get', 'none'], ['keys'], ['delete', 'days']].map(([op, key, value]) => ['POST', './api/addons/store', { id: 'keeper', op, ...(key ? { key } : {}), ...(value ? { value } : {}) }]), 'each asked of the board once, for this window\'s add-on whatever the view called itself');

  const rowReads = () => asked(w, '/GET \\.\\/api\\/addons$/');
  let reads0 = await rowReads();
  const REFUSED = CODES.filter((c) => c !== 'off');
  await give(w, REFUSED.flatMap((c) => [{ type: 'read', id: `r-${c}`, what: 'work', from: c, to: TO }, { type: 'store', id: `s-${c}`, op: 'get', key: c }]));
  eq(await answered(w, REFUSED.flatMap((c) => [`r-${c}`, `s-${c}`])), REFUSED.flatMap((c) => [bad(`r-${c}`, c), bad(`s-${c}`, c)]), `what the board refuses is told by its own code: ${REFUSED.join(', ')}`);
  await sleep(300);
  eq(await rowReads() - reads0, 0, 'and none of those is a reason to read the add-on\'s state again');
  await give(w, [{ type: 'read', id: 'r-off', what: 'work', from: 'off', to: TO }]);
  eq(await answered(w, ['r-off']), [bad('r-off', 'off')], '"off" is told too');
  await sleep(300);
  ok(await rowReads() > reads0, 'and is: another window may have turned it off');
  await give(w, [{ type: 'read', id: 'r-other', what: 'work', from: 'other', to: TO }, { type: 'store', id: 's-away', op: 'get', key: 'away' }, { type: 'store', id: 's-large', op: 'set', key: 'large', value: 'x' }]);
  eq(await answered(w, ['r-other', 's-away', 's-large']), [bad('r-other', 'fault', 'Something of the board.'), bad('s-away', 'fault'), bad('s-large', 'store_full')], 'a code no view was promised is "fault" with the board\'s words, a board that is away is "fault", and a value too large for any request is "store_full"');
  n = (await halfFrom(w, 0)).length;
  await give(w, [{ type: 'read', id: 'r-odd', what: 'work', from: { a: 1 }, to: TO }, { type: 'store', id: 's-odd', op: 'set', key: 'no-json' }, { type: 'read', what: 'work', from: FROM, to: TO }]);
  eq([await answered(w, ['r-odd', 's-odd']), await halfFrom(w, n)], [[bad('r-odd', 'bad_request'), bad('s-odd', 'bad_request')], []], 'a time that is no word, a value JSON does not have: "bad_request", and with no id nothing; the board is asked none of them');

  h.holds.length = 0;   // `board` leaves some behind
  await give(w, [{ type: 'call', id: 'q1', tool: 'hold', arguments: { k: 1 } }, { type: 'read', id: 'q2', what: 'work', from: 'hold', to: TO }, { type: 'store', id: 'q3', op: 'get', key: 'hold' }, { type: 'call', id: 'q4', tool: 'hold', arguments: { k: 4 } }, { type: 'read', id: 'q5', what: 'work', from: FROM, to: TO }, { type: 'store', id: 'q6', op: 'keys' }]);
  await waitFor(async () => h.holds.length === 2 && (await halfFrom(w, n)).length >= 2, 'two calls, a read and a store are under way');
  await sleep(500);
  eq((await halfFrom(w, n)).length, 2, 'a `call`, a `read` and a `store` share the four at once: the fifth and the sixth wait');
  h.holds.splice(0).forEach((x) => x.go());
  await w.evalJs(`window.__go.splice(0).forEach((go) => go()); 'ok'`);
  eq((await answered(w, ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'])).map((r) => [r.id, r.ok]), [1, 2, 3, 4, 5, 6].map((k) => [`q${k}`, true]), 'and each is answered, once');

  console.log('\nthe same, from the board itself');
  const NEW = { compatibility: { orchestratinator: '>=0.20.3' }, reads: ['work'], storage: true };
  const viewer = (id, name, more) => addFile({ manifest: { manifest_version: 1, id, name, version: '1.0.0', description: 'Reads and keeps.', author: { name: 'APPideas' }, view: { entry_point: 'view.html', scope: 'floor' }, ...more }, view: KEEPER }, { floors: ['docs-site', 'site-rebuild'] });
  await viewer('diary', 'Diary', NEW);
  await viewer('bare', 'Bare', {});
  const span = db.prepare(`INSERT INTO work_spans (channel, agent, host_id, session_id, kind, ask, started_at, ended_at) VALUES (?, ?, 'studio', 's-1', ?, ?, ?, ?)`);
  span.run('site-rebuild', 'dev', 'working', null, '2026-12-20 09:00:00.250', '2026-12-20 09:30:00.000');
  span.run('docs-site', 'ana', 'waiting', 'permission_request', '2026-12-20 10:00:00.000', '2026-12-20 10:05:00.000');
  span.run('mobile-app', 'eve', 'working', null, '2026-12-20 11:00:00.000', '2026-12-20 11:05:00.000');
  const d = await hooked({ base: `${base}/addon?id=diary` }, TOLD);
  const e = await hooked({ base: `${base}/addon?id=bare` }, TOLD);
  eq([await toldInit(d), await toldInit(e)], [CAN, ['save']], '`can` says what each manifest was granted');
  await give(d, [{ type: 'read', id: 'w1', what: 'work', from: FROM, to: TO }, { type: 'read', id: 'w2', what: 'work', from: FROM, to: TO, floor: 'docs-site', cursor: null }]);
  const [all, docs] = await answered(d, ['w1', 'w2']);
  const said = (r) => r.structured?.rows.map((x) => [x.floor, x.floor_name, x.agent, x.computer, x.kind, x.ask, new Date(x.start).toISOString(), new Date(x.end).toISOString(), x.cut]);
  const DEV = ['site-rebuild', 'site-rebuild', 'dev', 'Studio Mac', 'working', null, '2026-12-20T09:00:00.250Z', '2026-12-20T09:30:00.000Z', false];
  const ANA = ['docs-site', 'docs-site', 'ana', 'Studio Mac', 'waiting', 'permission_request', '2026-12-20T10:00:00.000Z', '2026-12-20T10:05:00.000Z', false];
  eq([said(all), all.structured?.next, said(docs)], [[DEV, ANA], null, [ANA]], 'the record: both of its floors with none named, one when it is, never a third; the times are the ones that were');
  await give(d, [{ type: 'store', id: 'k1', op: 'set', key: 'days', value: { days: 7, of: ['a'] } }]);
  eq(await answered(d, ['k1']), [good('k1', null)], 'a setting is kept');
  await d.goto(`${base}/addon?id=diary`);
  await toldInit(d);
  await give(d, [{ type: 'store', id: 'k2', op: 'get', key: 'days' }, { type: 'store', id: 'k3', op: 'keys' }]);
  eq(await answered(d, ['k2', 'k3']), [good('k2', { value: { days: 7, of: ['a'] } }), good('k3', { keys: ['days'] })], 'and is there when the window is opened again');
  await give(d, [{ type: 'store', id: 'k4', op: 'delete', key: 'days' }]);
  await answered(d, ['k4']);
  await give(d, [{ type: 'store', id: 'k5', op: 'get', key: 'days' }]);
  eq(await answered(d, ['k4', 'k5']), [good('k4', null), good('k5', { value: null })], 'until it is deleted');
  await give(d, [{ type: 'read', id: 'x1', what: 'work', from: TO, to: FROM }, { type: 'read', id: 'x2', what: 'tasks', from: FROM, to: TO }, { type: 'store', id: 'x3', op: 'set', key: 'Not A Key', value: 1 }, { type: 'store', id: 'x4', op: 'set', key: 'days' }, { type: 'store', id: 'x5', op: 'set', key: 'days', big: 70_000 }, { type: 'store', id: 'x6', op: 'set', key: 'days', big: 5_000_000 }, { type: 'read', id: 'x7', what: 'work', from: FROM, to: TO, floor: 'mobile-app' }]);
  await give(e, [{ type: 'read', id: 'y1', what: 'work', from: FROM, to: TO }, { type: 'store', id: 'y2', op: 'keys' }]);
  eq([await answered(d, ['x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7']), await answered(e, ['y1', 'y2'])],
    [[bad('x1', 'bad_range'), bad('x2', 'bad_request'), bad('x3', 'bad_request'), bad('x4', 'bad_request'), bad('x5', 'store_full'), bad('x6', 'store_full'), bad('x7', 'off')], [bad('y1', 'not_granted'), bad('y2', 'not_granted')]],
    'and its refusals come through by their codes: an end before its start, no such record, a bad key, no value, over 64 KB, over any request, a floor it is not on; and to one that was granted neither, not_granted');
  await d.close(); await e.close();

  await until(w2, `window.__told.filter((m) => /^slow/.test(m.id)).length === 2`, 'the two the board never answered are answered', 40000);
  const took = await w2.evalJs(`window.__toldAt.slow - window.__halfAt[0]`);   // on the page's own clock
  ok(took >= 29000 && took < 36000 && JSON.stringify(await answered(w2, ['slow', 'slow-too'])) === JSON.stringify([bad('slow', 'timeout'), bad('slow-too', 'timeout')]), `one the board never answers is "timeout" after 30 s (${(took / 1000).toFixed(1)} s)`, JSON.stringify(await answered(w2, ['slow', 'slow-too'])));
  await w.close(); await w2.close();
}

/* =====================================================================
 * Where an add-on's window opens, and a list of many (costmo, 2026-12-27:
 * on three screens it opened on another than the press; "what happens when
 * someone has 15"). The page's screens are made up: a headless browser has
 * one, and opens every window in one place, so what is read is what the
 * page asks for. The second press moves a real window, and the calls it
 * gets are read.
 * ===================================================================== */

if (PART('place')) {
  console.log('\nan add-on\'s window opens where the press was');
  const made = (i) => addFile({ manifest: { manifest_version: 1, id: `made-${i}`, name: `Made-up ${i}`, version: '1.0.0', description: 'A window.', author: { name: 'APPideas' }, view: { entry_point: 'view.html', scope: 'board' } }, view: QUIET_VIEW });
  // A press's place on the desktop, whichever screen is played; a key's click has none and keeps none.
  const SCREENS = `window.__off = { x: 0, y: 0 }; window.__clicks = []; (() => {
    for (const k of ['screenX', 'screenY']) { const d = Object.getOwnPropertyDescriptor(MouseEvent.prototype, k); Object.defineProperty(MouseEvent.prototype, k, { configurable: true, get() { const v = d.get.call(this); return v || this.clientX ? v + window.__off[k === 'screenX' ? 'x' : 'y'] : v; } }); }
    addEventListener('click', (e) => window.__clicks.push([e.screenX, e.screenY]), true); })()`;
  const onScreen = (page, at, off = { x: at.left, y: at.top }) => page.evalJs(`(() => { window.__off = ${JSON.stringify(off)}; for (const [k, v] of Object.entries(${JSON.stringify({ availLeft: at.left, availTop: at.top, availWidth: at.width, availHeight: at.height })})) Object.defineProperty(screen, k, { configurable: true, get: () => v }); return 'ok'; })()`);
  const placeOf = ([x, y], size, area) => { const width = Math.min(size.width, area.width); const height = Math.min(size.height, area.height); const put = (v, lo, hi) => Math.round(Math.max(lo, Math.min(v, hi))); return { width, height, left: put(x - width / 2, area.left, area.left + area.width - width), top: put(y - height / 2, area.top, area.top + area.height - height) }; };
  const askedFor = (r) => `popup=yes,width=${r.width},height=${r.height},left=${r.left},top=${r.top}`;
  const SIZE = { width: 900, height: 700 };
  const BIG = { left: 0, top: 25, width: 2560, height: 1415 };
  const SECOND = { left: 6400, top: -529, width: 1920, height: 1055 };
  const h = await fresh(); // with floors: an empty board opens New team over the header
  await made(1);
  const p = await hooked({ base: `${base}/` }, SCREENS);
  /** Pressed with nothing open: what the page asked for, beside the place the press gives. */
  const opens = async (press, id, area, from = null) => {
    await p.evalJs(`window.__opened.length = 0; window.__clicks.length = 0; 'ok'`);
    await press();
    const w = await attach((u) => u.endsWith(`/addon?id=${id}`), { port: CDP }).catch(async (e) => { throw new Error(`${e.message.split(' — ')[0]}; asked ${await p.evalJs('JSON.stringify([window.__opened, window.__clicks, document.visibilityState])')}`); });
    const at = from ?? (await J(p, `window.__clicks.at(-1)`));
    const got = [await J(p, `window.__opened`), [[`./addon?id=${id}`, `orch-addon-${id}`, askedFor(placeOf(at, SIZE, area))]]];
    return { w, at, got };
  };
  const shut = async (w, id) => { await w.close(); await until(p, `!aoWins.get(${JSON.stringify(id)}) || aoWins.get(${JSON.stringify(id)}).closed`, 'the window is closed'); await p.front(); };
  await p.front();
  const ONE = '#hdr-group [data-addon="made-1"]';
  await until(p, `!!document.querySelector('${ONE}')`, 'the header has the one', 15000);

  await onScreen(p, BIG, { x: 300, y: 700 });
  let o = await opens(() => p.press(ONE), 'made-1', BIG);
  eq(o.got[0], o.got[1], `the header's button: 900 × 700, centred on the press (${o.at})`);
  await shut(o.w, 'made-1');
  await onScreen(p, SECOND);
  o = await opens(() => p.press(ONE), 'made-1', SECOND);
  eq([o.got[0], o.at[0] > 6400 && o.at[1] < 0], [o.got[1], true], `a press on a second screen, right of the first and above it (6400, -529): on that screen (${o.at})`);
  await shut(o.w, 'made-1');
  await onScreen(p, SECOND, { x: SECOND.left + SECOND.width - 1280, y: SECOND.top + SECOND.height - 40 });
  o = await opens(() => p.press(ONE), 'made-1', SECOND);
  eq([o.got[0], /left=7420,top=-174$/.test(o.got[0][0]?.[2] ?? '')], [o.got[1], true], `a press in that screen's bottom right corner: the whole window on it (${o.at})`);
  await shut(o.w, 'made-1');
  const SMALL = { left: 0, top: 25, width: 800, height: 575 };
  await onScreen(p, SMALL, { x: 0, y: 0 });
  o = await opens(() => p.press(ONE), 'made-1', SMALL);
  eq([o.got[0], o.got[0][0]?.[2]], [o.got[1], askedFor(SMALL)], 'a screen smaller than 900 × 700: the size of that screen');
  await shut(o.w, 'made-1');

  console.log('\nby the keyboard');
  await onScreen(p, BIG, { x: 0, y: 0 });
  const middle = await J(p, `(() => { const b = document.querySelector('${ONE}'); b.focus(); const r = b.getBoundingClientRect(); return [window.screenX + (window.outerWidth - window.innerWidth) / 2 + r.left + r.width / 2, window.screenY + (window.outerHeight - window.innerHeight) + r.top + r.height / 2]; })()`);
  o = await opens(() => p.key('Enter', { text: '\r' }), 'made-1', BIG, middle);
  eq([o.got[0], await J(p, `window.__clicks.at(-1)`)], [o.got[1], [0, 0]], 'Enter on the button, which has no pointer: centred on the button');

  console.log('\na second press');
  const watch = (w) => w.evalJs(`(() => { window.__calls = []; for (const k of ['focus', 'moveTo', 'resizeTo']) { const was = window['__' + k] ??= window[k].bind(window); window[k] = (...x) => { window.__calls.push([k, ...x]); return was(...x); }; } return 'ok'; })()`);
  const NOW = await o.w.windowBounds({ left: 40, top: 60, width: 640, height: 480 });
  const outer = await J(o.w, `({ width: window.outerWidth, height: window.outerHeight })`);
  await watch(o.w);
  const again = async (area, off) => { await onScreen(p, area, off); await p.front(); await p.evalJs(`window.__opened.length = 0; window.__clicks.length = 0; 'ok'`); await o.w.evalJs(`window.__calls.length = 0; 'ok'`); await p.press(ONE); await sleep(400); const at = await J(p, `window.__clicks.at(-1)`); return { calls: await J(o.w, `window.__calls`), opened: await J(p, `window.__opened`), place: placeOf(at, outer, area) }; };
  let s = await again(BIG, { x: 300, y: 700 });
  eq([s.opened, s.calls], [[], [['focus'], ['moveTo', s.place.left, s.place.top], ['focus']]], `brings the open window to the press, at the size the person gave it (${NOW.width} × ${NOW.height}), and opens nothing`);
  await p.evalJs(`window.__asked2 = 0; Object.defineProperty(screen, 'isExtended', { configurable: true, get: () => true }); window.getScreenDetails = () => { window.__asked2++; return Promise.resolve({}); }; 'ok'`);
  s = await again(SECOND);
  eq([s.opened, s.calls, await p.evalJs(`window.__asked2`)], [[], [['focus'], ['moveTo', s.place.left, s.place.top], ['focus'], ['focus'], ['moveTo', s.place.left, s.place.top], ['focus']], 1],
    'pressed on another screen than the window stands on: the browser\'s leave is asked, once, and the move made again with it');
  // The page forgets its handle, as one that was reloaded has: the browser finds the window by its name.
  await p.evalJs(`aoWins.clear(); Object.defineProperty(screen, 'isExtended', { configurable: true, get: () => false }); 'ok'`);
  s = await again(BIG, { x: 300, y: 700 }).catch((e) => ({ why: e.message }));
  const moved = await o.w.windowBounds();
  eq([(await targets({ port: CDP })).filter((u) => /addon\?id=made-1$/.test(u)).length, [moved.left, moved.top].join() !== [NOW.left, NOW.top].join()], [1, true], 'and one opened before the page was reloaded is brought too, not opened twice', JSON.stringify({ s, moved }));
  await shut(o.w, 'made-1');

  console.log('\nfifteen add-ons with a window each');
  for (let i = 2; i <= 15; i++) await made(i);
  await until(p, `!!document.querySelector('#hdr-group [data-hpop="addons"]')`, 'the header has a list', 15000);
  await onScreen(p, SECOND);
  const list = async (h) => { await p.resize(1280, h); await sleep(300); await until(p, `!document.getElementById('hdr-pop').hidden && document.querySelectorAll('#hdr-pop .hp-row').length === 15`, 'the list has fifteen rows');
    return J(p, `(() => { const pop = document.getElementById('hdr-pop'); const r = (q) => pop.querySelector(q).getBoundingClientRect(); const box = pop.getBoundingClientRect(); const rows = pop.querySelector('.hp-rows'); const foot = r('.hp-link'); const hit = (b) => { const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!e && pop.contains(e); };
      return { under: window.innerHeight - Math.round(box.bottom), head: r('h3').top > box.top && hit(r('h3')), foot: foot.bottom < box.bottom && hit(foot), scrolls: !!rows && rows.scrollHeight > rows.clientHeight, whole: pop.scrollHeight <= pop.clientHeight, half: rows ? Math.round([...rows.children].map((x) => rows.getBoundingClientRect().bottom - x.getBoundingClientRect().top).filter((v) => v > 0).at(-1)) : null, clip: getComputedStyle(pop).overflowY }; })()`); };
  await p.press('#hdr-group [data-hpop="addons"]');
  const short = await list(700);
  const lower = await list(560);
  // A row is 41 px with its line, and the first has none: 21 of the last is in sight, and the room left under the list is never a whole row.
  eq([short, lower].map(({ under, half, ...r }) => [r, under >= 8 && under < 8 + 41, half]), [700, 560].map(() => [{ head: true, foot: true, scrolls: true, whole: true, clip: 'visible' }, true, 21]), 'in a window 700 px high, and in one of 560, the list ends 8 px or a little more above the bottom edge, its heading and "Manage in Settings" both in it, the rows scroll between them, and the last in sight is cut in half', JSON.stringify({ short, lower }));
  await list(700);
  await both(p, 'header-fifteen', null);
  const tall = await list(1200);
  eq([tall.under > 8, tall.scrolls, tall.foot], [true, false, true], 'in a tall one it is as high as its rows, and nothing scrolls');
  await list(700);
  await p.evalJs(`document.querySelector('#hdr-pop .hp-row:last-of-type').scrollIntoView({ block: 'nearest' }); document.querySelector('#hdr-pop .hp-rows')?.scrollTop ?? 0`).then(async (top) => {
    await sleep(2600);
    eq([top > 0, await p.evalJs(`document.querySelector('#hdr-pop .hp-rows')?.scrollTop`)], [true, top], 'scrolled to the last, it stays there as the page polls');
  });
  const last = await p.evalJs(`document.querySelector('#hdr-pop .hp-row:last-of-type').dataset.addon`);
  o = await opens(() => p.press('#hdr-pop .hp-row:last-of-type'), last, SECOND);
  eq([o.got[0], await p.evalJs(`document.getElementById('hdr-pop').hidden`)], [o.got[1], true], `the last row opens its own window at the press (${o.at}), and the list closes`);
  await shut(o.w, last);
  await p.press('#hdr-group [data-hpop="addons"]');
  await until(p, `!document.getElementById('hdr-pop').hidden`, 'the list again');
  const row = await J(p, `(() => { const b = document.querySelector('#hdr-pop .hp-row[data-addon="made-2"]'); b.focus(); const r = b.getBoundingClientRect(); return [window.screenX + (window.outerWidth - window.innerWidth) / 2 + r.left + r.width / 2, window.screenY + (window.outerHeight - window.innerHeight) + r.top + r.height / 2]; })()`);
  await onScreen(p, BIG, { x: 0, y: 0 });
  o = await opens(() => p.key('Enter', { text: '\r' }), 'made-2', BIG, row);
  eq(o.got[0], o.got[1], 'Enter on a row: centred on the row, read before the list closed');
  await shut(o.w, 'made-2');
  await p.close();
  h.running = false;
}

for (const h of hosts) h.running = false;
probe.server.close();
console.log(fails ? `\nFAIL · ${fails} of ${total} red` : `\nPASS · ${total} of ${total}`);
process.exit(fails ? 1 : 0);
