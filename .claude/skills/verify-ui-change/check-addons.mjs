#!/usr/bin/env node
/**
 * Add-ons on the page (0.20; contract board.addons, and the designer's
 * SPEC.md for every word): the Settings section, the public list that +
 * opens, adding one from the list or from a folder, an update, the header
 * icon, a view's window and its message API, and an add-on's tool on a
 * permission.
 *
 *   run-check-addons.sh <dir>         # the whole fixture; see there
 *
 * One real board on a scratch DB. The owner's computers are stand-in hosts
 * in this process, over the real /api/host/* routes: they register, take
 * work, open "their folder dialog" (answering `pick` and `browse` as
 * host/index.js does) and answer every `addon` item (read, add, sync,
 * check, secret, forget, remove, call). What a host is handed is how the
 * check reads what the page really sent.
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
 * 127.0.0.1, and every other board with `off`, so nothing here asks
 * GitHub. Every request for it is kept apart from the probe's log, and the
 * rows count them: none until the list is opened, one at the open. A
 * computer's "download" of a listed add-on is the stand-in host's `listed`
 * (as test/addons.mjs has it). The board keeps a read of the list for ten
 * minutes and no route lets it go, so where the list must change under
 * the page the check has the board read for an add-on its copy does not
 * hold (relist), which is how a real board comes to read it again.
 *
 * A stand-in computer says of each add-on what it is really missing (the
 * first needed setting it was not given, the first needed key it has not
 * kept) unless the check has told it to say something else: a line read off
 * the page is then one the board gave after the computer's own answer.
 *
 * Some refusals cannot be brought about in the time a check has (a computer
 * that says nothing costs the board 35 s) or only in a race with the page's
 * own reads (a computer that leaves between a read and a press). For those
 * the board's answer to the page's next request is given by the check, in
 * the contract's own shape (answerNext); each such row says so.
 *
 * Env: DB_FILE (the board's scratch database), PROBE_PORT, GUEST_BASE (a
 * relay-hop.mjs signing as a guest), BASE_BOARD (a board from the tree
 * before this change, for "nothing else on screen changed"; without it the
 * reading recorded below is used, and the row says so), BOARD_CONTAINER
 * (what the board under test was given as ORCH_BOARD_CONTAINER, so that a
 * stand-in computer can be the one the board's own update reaches),
 * TEMPLATE_DIR (the add-ons template, read only, for a picture of its view).
 */
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { open, attach, targets } from './drive.mjs';
import { boardProtocol } from './board-protocol.mjs';
await import('../../../src/node-floor.js').catch((e) => { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; });

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(`${REPO}/package.json`);
const Database = require('better-sqlite3');
const { validateManifest } = await import(`${REPO}/src/addon-manifest.js`);
const { listEntry, LIST_PAGE } = await import(`${REPO}/src/addon-list.js`);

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => { total++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) fails++; return !!cond; };
const eq = (got, want, msg) => ok(JSON.stringify(got) === JSON.stringify(want), msg, `got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);

// What a wait that ran out says: the words of the dialog on top (or the page), and a picture beside the others.
const until = (page, expr, what, timeout = 10000) => page.waitFor(expr, { timeout })
  .catch(async () => {
    await page.shot(`${shots}/STOPPED.png`).catch(() => {});
    throw new Error(`${what} — not in ${timeout / 1000} s; on screen: ${String(await page.evalJs(`([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).innerText.slice(0, 400)`).catch(() => '?')).replace(/\s+/g, ' ')}`);
  });
const waitFor = async (fn, what, ms = 10000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`${what} — not in ${ms / 1000} s`); await sleep(60); } };
const J = (page, expr) => page.evalJs(`JSON.stringify(${expr})`).then((s) => (s === undefined ? undefined : JSON.parse(s)));
const text = (page, sel) => page.evalJs(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
const words = (page, sel) => page.evalJs(`(document.querySelector(${JSON.stringify(sel)})?.textContent ?? '').replace(/\\s+/g, ' ').trim()`);
const has = (page, sel) => page.evalJs(`!!document.querySelector(${JSON.stringify(sel)})`);
const seen = (page, sel) => page.evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; })()`);
/** Both themes of one thing, at 1280: <name>-light.png and <name>-dark.png. */
const both = async (page, name, selector = null, opts = {}) => {
  for (const scheme of ['light', 'dark']) {
    await page.scheme(scheme);
    await sleep(150);
    await page.shot(`${shots}/${name}-${scheme}.png`, selector, { scale: 2, ...opts });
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
const JIRA_ICON = svg('<path d="M3.5 9V6h17v3a3 3 0 0 0 0 6v3h-17v-3a3 3 0 0 0 0-6z"/><path d="M14 6v2.5M14 11v2M14 15.5V18"/>');
const TRELLO = {
  manifest_version: 1, id: 'trello', name: 'Trello', version: '1.2.0', description: 'Cards and lists for your agents.', author: { name: 'APPideas' },
  user_config: { key: { type: 'string', title: 'Key', sensitive: true }, secret: { type: 'string', title: 'Secret', sensitive: true } },
  server: { type: 'node', entry_point: 'connector.js', tools: ['list_cards'] },
};
const FILES = {
  manifest_version: 1, id: 'folder-viewer', name: 'Folder viewer', version: '0.1.0', description: 'Look through a folder in a window.', author: { name: 'APPideas' },
  icon: 'icon.svg', view: { entry_point: 'view.html', scope: 'board' },
};
const FILES_ICON = svg('<path d="M3 18.5V6h6l2 2.5h10v10z"/>');
const MUTE = {
  manifest_version: 1, id: 'mute', name: 'Mute', version: '0.0.1', description: 'A window that never speaks.', author: { name: 'APPideas' },
  view: { entry_point: 'view.html', scope: 'board' },
};
const filler = (i, name) => ({
  manifest_version: 1, id: `more-${i}`, name, version: `1.0.${i}`, description: `${name} for your agents.`, author: { name: 'APPideas' },
  server: { type: 'node', entry_point: 'connector.js', tools: ['run'] }, sites: ['example.org'],
});
const FOLDERS = {
  '/Users/dana/addons/jira': { manifest: JIRA, icon: JIRA_ICON, view: VIEW },
  '/Users/dana/addons/jira-copy': { manifest: JIRA, icon: JIRA_ICON, view: VIEW },
  '/Users/dana/addons/trello': { manifest: TRELLO },
  '/Users/dana/addons/folder-viewer': { manifest: FILES, icon: FILES_ICON, view: '<p style="font:13px sans-serif;margin:12px">Folders</p><script>parent.postMessage({ orch: 1, type: "ready", api: 1 }, "*")</script>' },
  '/Users/dana/addons/mute': { manifest: MUTE, view: '<p style="font:13px sans-serif;margin:12px">Says nothing.</p>' },
  '/Users/dana/addons/too-new': { manifest: { ...JIRA, id: 'too-new', name: 'Newer', compatibility: { orchestratinator: '>=9.1.0' } }, icon: JIRA_ICON, view: VIEW },
  '/Users/dana/addons/same-name': { manifest: { ...TRELLO, id: 'trello-two', name: 'Jira' } },
  ...Object.fromEntries(['Issue feed', 'Build status', 'Release notes', 'Time log', 'Glossary', 'Standup'].map((n, i) => [`/Users/dana/addons/more-${i + 1}`, { manifest: filler(i + 1, n) }])),
};
// The template's own files, as they are on disk, its manifest whole: what
// it asks of the board's version is judged by the board (needsBoard counts
// a board from before add-ons as the version they came in).
if (TEMPLATE_DIR) {
  const man = JSON.parse(readFileSync(`${TEMPLATE_DIR}/addon.json`, 'utf8'));
  FOLDERS['/Users/dana/addons/sample'] = { manifest: man, icon: man.icon ? readFileSync(`${TEMPLATE_DIR}/${man.icon}`, 'utf8') : undefined, view: readFileSync(`${TEMPLATE_DIR}/${man.view.entry_point}`, 'utf8') };
}
for (const [path, f] of Object.entries(FOLDERS)) {
  const v = validateManifest(f.manifest, { connector: f.manifest.server ? 2000 : null, view: f.view == null ? null : Buffer.byteLength(f.view), icon: f.icon == null ? null : Buffer.byteLength(f.icon) });
  if (!v.ok && path !== '/Users/dana/addons/too-new') throw new Error(`the fixture at ${path} is not a manifest this tree takes: ${v.fault}`);
}

/* ---------- the public list's fixture ---------- */

const PROGRAM = { server: { type: 'node', entry_point: 'connector.js', tools: ['run'] } };
const WINDOW = { view: { entry_point: 'view.html', scope: 'board' } };
const listed = (id, name, description, over = {}) => ({ manifest_version: 1, id, name, version: '1.0.0', description, author: { name: 'APPideas' }, ...over });
/**
 * Nine add-ons the list holds, by id. A name, a summary and an author as
 * long as a manifest may make them (24, 80 and 40) are Linear's: the row
 * has to hold all three.
 * Jira is the one the folder rows add, a version on: added from a folder,
 * it reads "Added" in the list whatever the list has.
 */
const LISTED = {
  calendar: listed('calendar', 'Calendar', 'See what is due on every floor this week.', { author: { name: 'Dana Reyes' }, icon: 'icon.svg', ...WINDOW }),
  changelog: listed('changelog', 'Changelog', 'Write release notes from merged work.', { ...PROGRAM }),
  future: listed('future', 'Future', 'Plans the quarter after next.', { compatibility: { orchestratinator: '>=9.1.0' }, ...WINDOW }),
  jira: { ...JIRA, version: '0.4.0' },
  linear: listed('linear', 'Linear issues and cycles', 'Find, file and move Linear issues, cycles and projects from each of your floors.', { author: { name: 'The Linear Add-on Working Group at Acme.' }, ...PROGRAM, sites: ['linear.app'] }),
  notes: listed('notes', 'Notes', 'Keep notes beside your floors.', { ...PROGRAM, sites: ['example.org'], user_config: { folder: { type: 'string', title: 'Folder' }, key: { type: 'string', title: 'Key', sensitive: true } } }),
  pager: listed('pager', 'Pager', 'Page whoever is on call.', { author: { name: 'Dana Reyes' }, ...PROGRAM }),
  timer: listed('timer', 'Standup timer', 'Time a standup, floor by floor.', { ...WINDOW }),
  weather: listed('weather', 'Weather', 'The forecast where each computer is.', { ...PROGRAM, sites: ['example.org'] }),
};
const ICONS = { calendar: svg('<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>'), jira: JIRA_ICON };
const NINE = Object.keys(LISTED);
const EIGHT = NINE.filter((id) => id !== 'weather');
const namesOf = (ids, from = LISTED) => ids.map((id) => from[id].name).sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' }));
const QUIET_VIEW = '<p style="font:13px sans-serif;margin:12px">A listed view.</p><script>parent.postMessage({ orch: 1, type: "ready", api: 1 }, "*")</script>';
/** What a computer's download of a listed add-on finds: a folder's shape. */
const download = (manifest, icon = ICONS[manifest.id]) => ({ manifest, ...(manifest.icon && icon ? { icon } : {}), ...(manifest.view ? { view: manifest.id === 'jira' ? VIEW : QUIET_VIEW } : {}) });
/** One line of index.json as the list's own tools write it, from the manifest its archive holds. */
const entryOf = (m, over = {}) => ({
  id: m.id, name: m.name, version: m.version, description: m.description, author: m.author, license: 'MIT',
  ...(m.icon && ICONS[m.id] ? { icon: ICONS[m.id] } : {}), ...(m.sites ? { sites: m.sites } : {}),
  server: !!m.server, tools: m.server?.tools?.length ?? 0, view: !!m.view, ...(m.compatibility ? { compatibility: m.compatibility } : {}),
  path: `add-ons/${m.id}`, archive: `${m.id}-${m.version}.tgz`, size: 4096, sha256: 'a'.repeat(64), ...over,
});
/** An index of these ids; `over` gives another manifest for an id (a newer version of it). */
const listIndex = (ids, over = {}) => ({ index: 1, addons: ids.map((id) => entryOf(over[id] ?? LISTED[id])) });
for (const id of NINE) if (!listEntry(entryOf(LISTED[id]))) throw new Error(`the list's fixture entry ${id} is not one this tree lists`);
if (LISTED.linear.description.length !== 80 || LISTED.linear.author.name.length !== 40 || LISTED.linear.name.length !== 24) throw new Error('the long row of the list\'s fixture is not 24, 80 and 40 characters');
// A view that works on one floor, with no program and no settings: what a window covers when its add-on is on no floor.
FOLDERS['/Users/dana/addons/floor-notes'] = { manifest: { manifest_version: 1, id: 'floor-notes', name: 'Floor notes', version: '0.2.0', description: 'Notes kept for one floor.', author: { name: 'APPideas' }, view: { entry_point: 'view.html', scope: 'floor' } }, view: QUIET_VIEW };
if (!validateManifest(FOLDERS['/Users/dana/addons/floor-notes'].manifest, { connector: null, view: Buffer.byteLength(QUIET_VIEW), icon: null }).ok) throw new Error('the floor-notes fixture is not a manifest this tree takes');

/* ---------- a stand-in host ---------- */

const hosts = [];
/**
 * One of the owner's computers. `pick` is what its folder dialog does next
 * ({ mode: 'chosen' | 'cancelled' | 'failed', path, delay }); `state` what
 * the check has told it to say of an add-on (with none, it says what it is
 * really missing: `honest`); `delay` holds an op's answer (ms, by op);
 * `refuse.secret` is a key store that will not keep a key; `container` makes
 * it the computer the board's own update reaches; `seen` is every work item
 * it was handed.
 */
function makeHost(id, name, { dialog = true, addons = 1, container = null, lists = false } = {}) {
  const H = { 'content-type': 'application/json', 'x-orchestratinator-key': KEY };
  const h = {
    id, name, dialog, addons, boot: `${id}-run-1`, desks: [], running: true, done: [], seen: [],
    pick: { mode: 'cancelled' }, state: {}, delay: {}, kept: {}, sources: {}, fetched: [], reports: [], queue: [], nexts: [], holds: [], calls: [],
    readAnswer: null, callAnswer: null, away: false, quiet: false, last: 0,
    container, synced: {}, refuse: {},
    // The public list, as test/addons.mjs has it: `lists`, whether it says
    // `addons_list: 1`; `listed`, id -> what its download of that add-on
    // finds (a folder's shape), or a function that answers the read itself;
    // `held`, the downloads it still has, which an add is made from;
    // `lost`, how many of the next adds find the download gone (a real
    // host answers addon_changed then).
    lists, listed: {}, held: {}, lost: 0,
  };
  /** The files an add-on on this computer came from: a folder, or a download it holds. */
  const filesOf = (source) => FOLDERS[source] ?? (String(source ?? '').startsWith('list:') ? h.held[String(source).slice(5)] : null) ?? null;
  /** What this computer says of an add-on by itself: the first needed setting it was not given or key it has not kept, else ok. */
  const honest = (aid) => {
    const config = filesOf(h.sources[aid])?.manifest.user_config ?? {};
    const given = h.synced[aid]?.settings ?? {};
    for (const [k, c] of Object.entries(config)) {
      if (!c.required) continue;
      if (c.sensitive ? !(h.kept[aid] ?? []).includes(k) : given[k] === undefined || given[k] === null || given[k] === '') return { code: 'needs_setting', field: k };
    }
    return { code: 'ok' };
  };
  const stateOf = (aid) => h.state[aid] ?? honest(aid);
  const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: H, body: JSON.stringify(body) }).then((r) => r.json()).catch((e) => ({ error: e.message }));
  // Away, it says nothing either: an answer it still owed would read as the computer being here.
  h.send = (events) => (h.away ? Promise.resolve({}) : post('/api/host/events', { host_id: id, events }));
  h.register = async () => post('/api/host/register', { host_id: id, name, protocol: await boardProtocol(base), boot: h.boot, desks: h.desks, roots: ['/Users/dana'], folders: [], dialog: h.dialog, turns: true, ...(h.addons ? { addons: h.addons } : {}), ...(h.addons && h.lists ? { addons_list: 1 } : {}), ...(h.container ? { board_container: h.container, supervised: true } : {}) });
  /** Told what to say of an add-on, it says it now; told null, it says what is true again. */
  h.says = (aid, state) => { if (state) h.state[aid] = state; else delete h.state[aid]; return h.send([{ type: 'addon-state', id: aid, state: stateOf(aid) }]); };
  h.ops = (op) => h.seen.filter((w) => w.kind === 'addon' && (!op || w.payload.op === op)).map((w) => w.payload);
  h.kinds = (kind) => h.seen.filter((w) => w.kind === kind);
  /** Tell the view what to do next: answered through its own `next` call. */
  h.order = (cmd) => { const wait = h.nexts.shift(); if (wait) wait(cmd); else h.queue.push(cmd); };
  h.reported = (what, from = 0) => h.reports.slice(from).filter((r) => r.what === what).map((r) => r.data);
  const now = () => new Date().toISOString();
  const listing = (path) => {
    const kids = [...new Set(Object.keys(FOLDERS).filter((p) => p.startsWith(`${path}/`)).map((p) => p.slice(path.length + 1).split('/')[0]))];
    return { type: 'browse', requested: path, path, root: '/Users/dana', parent: path.split('/').slice(0, -1).join('/') || '/', at: now(),
      self: { path, name: path.split('/').pop(), depth: 1, bound: null, trusted: true, git: false, last_active: null, sessions: 0 },
      entries: kids.map((k) => ({ path: `${path}/${k}`, name: k, depth: 2, bound: null })) };
  };
  const addon = async (p) => {
    if (h.delay[p.op]) await sleep(h.delay[p.op]);
    if (p.op === 'read' && p.list !== undefined) {
      const f = h.listed[p.list?.id];
      if (typeof f === 'function') return f(p);
      if (!f) return { ok: false, error: 'list_unreachable', detail: 'The list answered 404.' };
      h.held[p.list.id] = f;
      return { ok: true, manifest: f.manifest, icon: f.icon ?? null, source: `list:${p.list.id}`, sizes: { connector: f.manifest.server ? 2000 : null, view: f.view == null ? null : Buffer.byteLength(f.view), icon: f.icon == null ? null : Buffer.byteLength(f.icon) } };
    }
    if (p.op === 'read') {
      if (h.readAnswer) return h.readAnswer(p);
      const f = FOLDERS[p.path];
      return f ? { ok: true, manifest: f.manifest, icon: f.icon ?? null, source: p.path, sizes: { connector: f.manifest.server ? 2000 : null, view: f.view == null ? null : Buffer.byteLength(f.view), icon: f.icon == null ? null : Buffer.byteLength(f.icon) } } : { ok: false, error: 'addon_none' };
    }
    if (p.op === 'add') {
      const listed = p.list !== undefined;
      // The download is gone (the computer restarted, or a day passed): a real host says addon_changed.
      if (listed && h.lost > 0) { h.lost--; delete h.held[p.list.id]; }
      const f = listed ? h.held[p.list.id] : FOLDERS[p.path];
      if (!f) return { ok: false, error: listed ? 'addon_changed' : 'addon_none' };
      if (f.manifest.id !== p.expect_id) return { ok: false, error: 'addon_changed' };
      const source = listed ? `list:${p.list.id}` : p.path;
      const same = h.sources[f.manifest.id] === source;
      const dropped = same ? [] : (h.kept[f.manifest.id] ?? []);
      if (!same) h.kept[f.manifest.id] = [];
      h.sources[f.manifest.id] = source;
      return { ok: true, manifest: f.manifest, icon: f.icon ?? null, view: f.view ?? null, source, same_source: same, dropped };
    }
    if (p.op === 'sync') { for (const a of p.addons) h.synced[a.id] = a; return { ok: true, states: p.addons.map((a) => ({ id: a.id, state: stateOf(a.id) })) }; }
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
  const answer = async (w) => {
    if (w.kind === 'pick') {
      const p = h.pick;
      const start = w.payload?.start ?? '/Users/dana';
      await h.send([{ type: 'pick', state: 'open', at: now(), start }]);
      await sleep(p.delay ?? 300);
      const at = now();
      if (p.mode === 'chosen') return h.send([listing(p.path), { type: 'pick', state: 'chosen', at, start, path: p.path, parent: p.path.split('/').slice(0, -1).join('/') || '/' }]);
      if (p.mode === 'failed') return h.send([{ type: 'pick', state: 'failed', at, start, error: p.error ?? 'the folder dialog ended with exit code 1: no screen' }]);
      return h.send([{ type: 'pick', state: 'cancelled', at, start, why: null }]);
    }
    if (w.kind === 'browse') return h.send([listing(w.payload?.path ?? '/Users/dana')]);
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
const HOOK = `(() => { const f = window.fetch; window.__asked = []; window.__answers = []; window.__opened = []; window.__sent = [];
  const wo = window.open; window.open = function (...a) { window.__opened.push(a); return wo.apply(this, a); };
  window.__stub = null;
  window.fetch = function (u, o) { const s = String(u && u.url ? u.url : u); window.__asked.push((o && o.method ? o.method : 'GET') + ' ' + s);
    if (o && typeof o.body === 'string' && /api\\/addons\\/(read|add|set)$/.test(s)) window.__sent.push([s.replace(/^.*api\\/addons\\//, ''), o.body]);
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
const TAB_BOX = ['2px', '4px', '4px', 28, 28];
/** Where the tab's heading stands: its words' baseline and its row's own height and floor (designer, 19467: it must not move when the first add-on is added). */
const headAt = (page) => J(page, `(() => { const h = document.querySelector('#set-addons .set-bld-head'); const t = h.querySelector('.set-h'); const s = document.createElement('span'); s.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline'; t.append(s); const b = s.getBoundingClientRect().bottom; s.remove(); return [Math.round(b * 2) / 2, getComputedStyle(h).minHeight, Math.round(h.getBoundingClientRect().height * 2) / 2]; })()`);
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
const bodyParts = (page, id) => J(page, `[...document.querySelectorAll('#ao-body-${id} > *')].map((e) => e.querySelector(':scope > label, :scope > .l')?.textContent ?? e.className)`);
const tone = (page, id) => page.evalJs(`document.querySelector('#ao-ln-${id}').className.replace('ao-ln', '').trim()`);
const acts = (page, id) => J(page, `[...document.querySelectorAll('#ao-act-${id} > *')].map((e) => e.textContent)`);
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
const LIST_RX = '/api\\/addons\\/list/';
/** The board lets its copy of the list go, as a real one does: it is asked to read an add-on its copy does not hold, reads the list for it, and finds none. One request of the stand-in, which must be answering. */
const relist = async () => { const r = await api('/api/addons/read', { host_id: 'studio', list: 'zz-not-listed' }); if (r.body?.code !== 'list_gone') throw new Error(`relist: the board answered ${r.status} ${JSON.stringify(r.body)}`); };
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
/** "From a folder…", at the list's foot: the picker the + opened before there was a list. */
const fromFolder = async (page) => {
  // The foot moves down when the rows arrive, so the press waits for the list to be drawn (a person's press lands where they look).
  await until(page, `!!document.querySelector('#al-rows, #al-state:not([data-state="reading"])')`, 'the list is drawn', 15000);
  await sleep(150);
  await pressed(page, '#al-folder');
};
/** Out of the ask or the folder panel: Cancel there goes back to the list (SPEC 2a), and Cancel in the list closes. */
const cancelOut = async (page) => {
  await pressed(page, '#ao-add-cancel');
  await until(page, `!document.querySelector('#ao-add-panel, #ao-ask') || !!document.querySelector('#ao-add-panel.al')`, 'Cancel leaves the ask or the folder panel');
  if (await has(page, '#ao-add-panel.al')) await pressed(page, '#ao-add-cancel');
};
const sentBy = (page) => J(page, `window.__sent.map(([to, body]) => [to, JSON.parse(body)])`);
const pressed = async (page, sel) => { await until(page, `(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && !e.disabled && e.getClientRects().length > 0; })()`, `${sel} is there to press`); await page.evalJs(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`); await page.press(sel); };

/* =====================================================================
 * The fixture
 * ===================================================================== */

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
await openSettings(a);
await until(a, `!!document.querySelector('#set-addons #ao-add') && window.__asked.some((x) => /api\\/addons/.test(x))`, 'the Add-ons section is drawn');
await sleep(400);
const withAddons = [...before.sections];
withAddons.splice(withAddons.indexOf('set-buildings') + 1, 0, 'set-addons');
eq(await sections(a), withAddons, `Settings' sections are ${how}, with Add-ons straight after Buildings`);
eq(await J(a, `[...document.querySelectorAll('#set-updates .set-check')].map((l) => l.textContent.replace(/\\s+/g, ' ').trim()).filter((s) => s.startsWith('Check for updates'))`),
  ['Check for updates — once a day, from GitHub, add-ons included. Off, the board contacts GitHub only when you press Check now or open the list of add-ons.'],
  'the hint beside Check for updates says the daily check reads the add-ons too, and what Off still leaves: Check now, and opening the list of add-ons');
await both(a, 'updates-hint', '#set-updates');
eq(await words(a, '#set-addons'), 'Add-ons', 'with none added the section is its heading and nothing under it: no line is drawn');
ok(!(await has(a, '#ao-fold')) && !(await has(a, '#set-ao-body')) && !(await has(a, '#ao-list')), 'and no fold chevron while there are none');
ok(await seen(a, '#set-addons #ao-add.ibtn.add') && await a.evalJs(`document.querySelector('#ao-add').title`) === 'Add an add-on' && !(await has(a, '#set-addons .bld-total')), 'with the circled +, titled "Add an add-on", and no total');
await sleep(4500);
eq(await asked(a, '/api\\/addons/'), 1, 'opening Settings read the list once, and with none added nothing reads it again (4.5 s)');
await a.evalJs(`document.querySelector('#set-addons').scrollIntoView({ block: 'center' })`);
await both(a, 'section-none', '#set-addons');

console.log('\nthe + with no computer to add on');
ok(!(await a.evalJs(`document.querySelector('#ao-add').disabled`)), 'with no computer connected the + is not held');
await pressed(a, '#ao-add');
await until(a, `document.getElementById('dlg').open && !!document.querySelector('#ao-cannot')`, 'the + opens its panel');
eq(await J(a, `[document.querySelector('#ao-add-panel h3').textContent, [...document.querySelectorAll('#ao-cannot > *')].map((l) => l.textContent), [...document.querySelectorAll('#ao-add-panel .dlg-foot button')].map((b) => b.textContent), !!document.querySelector('#ao-pick, #ao-host, #ao-dirs')]`),
  ['Add an add-on', ['No computer is connected.'], ['Cancel'], false], 'the panel, headed "Add an add-on", says "No computer is connected." and has Cancel; no picker is drawn');
ok(await inText(a, '#ao-cannot-0'), 'in the text\'s own ink, not muted');
await both(a, 'add-no-computer', '#dlg');
await pressed(a, '#ao-add-cancel');
await until(a, `!document.getElementById('dlg').open`, 'Cancel closes it');
await closeSettings(a);

console.log('\nthe same from the floor view');
const f = await hooked({ base, view: 'floor', floor: 'site-rebuild' });
await until(f, `!!document.querySelector('#open-settings')`, 'the floor view draws');
await openSettings(f);
await until(f, `!!document.querySelector('#set-addons #ao-add')`, 'the Add-ons section is drawn from the floor view');
eq(await words(f, '#set-addons'), 'Add-ons', 'Settings opened from the floor view has the section too');
await closeSettings(f);

console.log('\nthe desktop app\'s tab, with none: /?settings=1&section=addons');
const tab = await hooked({ base: `${base}/?settings=1&section=addons` }, APP_UA);
await until(tab, `!!document.querySelector('#set-addons #ao-add')`, 'the settings page draws the section alone');
eq(await sections(tab), ['set-addons'], 'the page is the Add-ons section and no other');
eq(await words(tab, '#set-page'), 'Add-ons Add…', 'with none nothing is drawn under the heading there either, and the + carries a word: "Add…"');
ok(await tab.evalJs(`document.querySelector('#ao-add').matches('button.btn') && !document.querySelector('#ao-fold')`), 'the word is a .btn, and the section does not fold in the tab');
eq(await tabBox(tab), TAB_BOX, 'on the app\'s tab the section has 2 px over its heading and 4 px at each side: its edges stand at 28');
const headNone = await headAt(tab);
await both(tab, 'tab-none', '#set-page');
await pressed(tab, '#ao-add');
await until(tab, `!!document.querySelector('#set-ao-body #ao-cannot')`, 'on the page the + says why in the list\'s place');
eq([await words(tab, '#set-page'), await tab.evalJs(`document.querySelector('#ao-add').disabled`)], ['Add-ons Add… No computer is connected. Cancel', true], 'on the app\'s tab: "No computer is connected." and Cancel, in the page\'s flow, with no head of its own; the + is held while that stands');
await both(tab, 'tab-no-computer', '#set-page');
eq(await tabBox(tab), TAB_BOX, 'and it stands the same with the panel in the list\'s place');
// Held, Add… is under the pointer: a real pointer, so :hover is what a person gets.
await tab.hover('#ao-add');
await sleep(250);
eq(await J(tab, `(() => { const b = document.querySelector('#ao-add'); const cs = getComputedStyle(b); const p = document.createElement('button'); p.className = 'btn'; p.disabled = true; p.style.transition = 'none'; b.parentElement.append(p); const r = getComputedStyle(p); const out = [b.matches(':hover'), b.disabled, cs.color === r.color, cs.borderTopColor === r.borderTopColor, cs.opacity]; p.remove(); return out; })()`), [true, true, true, true, '0.5'],
  'held, Add… under the pointer keeps the border and the words it has at rest, at .5: it does not turn blue');
await both(tab, 'tab-add-held-under-pointer', '#set-page');
await tab.hover('#set-page');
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

/* ---------- a computer connects ---------- */

console.log('\nthe public list is asked for by nobody until it is opened');
eq([LS.hits.length, await asked(a, LIST_RX), await asked(f, LIST_RX), await asked(tab, LIST_RX)], [0, 0, 0, 0],
  'Settings opened from the board and from a floor, the app\'s tab, the + pressed with no computer: the list\'s stand-in has been asked nothing, and no page has asked the board for the list');

console.log('\na computer connects while the + is waiting for one: the list is opened');
LS.index = listIndex(EIGHT);
LS.delay = 1500;
await tab.front();
await watchList(tab);
const studio = makeHost('studio', 'Studio Mac', { container: CONTAINER, lists: true });
for (const id of NINE) studio.listed[id] = download(LISTED[id]);
await waitFor(async () => (await api('/api/addons')).body?.can_add?.length === 1, 'the board lists the one computer an add-on can be added on');
await until(tab, `!!document.querySelector('#set-ao-body #al-state[data-state="reading"] .pspin') && !document.querySelector('#ao-cannot')`, 'the panel goes on by itself to the list, which is being read', 15000);
eq(await listState(tab), ['reading', '', null, true], 'the list being read is the quiet spinner in the rows\' place, and no words');
await both(tab, 'tab-list-reading', '#set-page');
await rowsAre(tab, 8, 'the list is drawn in the section\'s place');
LS.delay = 0;
const firstRead = await J(tab, 'window.__al');
ok(firstRead.spin - firstRead.reading >= 380 && firstRead.drawn > firstRead.spin, `nothing is drawn for the first 400 ms of a read, then the spinner (it came ${Math.round(firstRead.spin - firstRead.reading)} ms after the read began, on the page's own clock)`, JSON.stringify(firstRead));
eq([LS.hits.length, `${LS.hits[0]?.method} ${LS.hits[0]?.url}`, /^appideas-orchestratinator\/\d/.test(LS.hits[0]?.headers['user-agent'] ?? ''), await asked(tab, LIST_RX), studio.kinds('pick').length], [1, 'GET /list/index.json', true, 1, 0],
  'once a computer is there the panel goes on by itself to the list, and that is when it is opened: the page asked the board for it once and the board asked the stand-in once, for index.json; no folder dialog is opened unasked');
eq(await J(tab, `[!!document.querySelector('#ao-add-panel h3'), !!document.querySelector('#ao-host'), !!document.querySelector('#al-q'), [...document.querySelectorAll('#al-rows .al-nm')].map((n) => n.textContent), [...document.querySelectorAll('#ao-add-panel .dlg-foot button')].map((b) => b.textContent)]`),
  [false, false, false, namesOf(EIGHT), ['From a folder…', 'Cancel']], 'on the app\'s tab the list takes the section\'s place with no head of its own: no Host with one computer, no search with eight entries, the rows by name, and the foot, "From a folder…" and Cancel');
eq(await J(tab, `(() => { const r = document.querySelector('#al-rows'); const cs = getComputedStyle(r); return [cs.overflowY, cs.maxHeight, r.scrollHeight <= r.clientHeight + 1, document.getElementById('dlg').open]; })()`), ['visible', 'none', true, false],
  'in the tab the rows do not scroll inside themselves, and no dialog is opened: the page grows with them');
eq(await J(tab, `[...document.querySelectorAll('#al-rows .al-det')].map((d) => [d.tagName, d.target, d.getAttribute('href'), d.rel]).slice(0, 2)`), [['A', '_blank', `${LIST_PAGE}/calendar`, 'noopener noreferrer'], ['A', '_blank', `${LIST_PAGE}/changelog`, 'noopener noreferrer']],
  '"Details" is a link to the add-on\'s own page in the public repository, opened in a new window (target="_blank", which the app hands to the person\'s browser)');
eq(await tabBox(tab), TAB_BOX, 'and the section stands where it did');
await both(tab, 'tab-list', '#set-page');
await tab.key('Escape');
await until(tab, `!document.querySelector('#ao-add-panel')`, 'Escape closes the list');
ok(true, 'Escape closes the list on the tab');
await pressed(tab, '#ao-add');
await rowsAre(tab, 8, 'the list, opened again');
eq([LS.hits.length, await asked(tab, LIST_RX)], [1, 2], 'opened a second time inside ten minutes: the page asks the board again, and the board does not ask the stand-in again');
await pressed(tab, '#ao-add-cancel');
await until(tab, `!document.querySelector('#ao-add-panel')`, 'Cancel puts the section back');
ok(true, 'Cancel in the list closes it');

/* ---------- adding one from a folder ---------- */

console.log('\nadding one from a folder: the picker, then the ask');
// A tab behind another is hidden and Chrome slows its timers to one a
// second, so the page being driven is brought to the front at each turn.
await a.front();
await openSettings(a);
studio.pick = { mode: 'chosen', path: '/Users/dana/addons/jira', delay: 1200 };
await pressed(a, '#ao-add');
await until(a, `document.getElementById('dlg').open && !!document.querySelector('#ao-add-panel')`, 'the + opens the board\'s dialog');
await rowsAre(a, 8, 'the + opens the list');
eq(await J(a, `(() => { const f = document.querySelector('#ao-add-panel .dlg-foot'); const l = document.querySelector('#al-folder'); const c = document.querySelector('#ao-add-cancel'); const cs = getComputedStyle(l); const fr = f.getBoundingClientRect();
  return [document.querySelector('#ao-add-panel h3').textContent, l.tagName, l.textContent, cs.borderTopWidth, cs.backgroundColor, cs.color === getComputedStyle(document.querySelector('#al-rows .al-det')).color, Math.round(l.getBoundingClientRect().left - fr.left), Math.round(fr.right - c.getBoundingClientRect().right), document.querySelector('#al-rows').getBoundingClientRect().bottom <= fr.top]; })()`),
  ['Add an add-on', 'BUTTON', 'From a folder…', '0px', 'rgba(0, 0, 0, 0)', true, 0, 0, true], 'the + opens the list in the dialog "Add an add-on"; under the rows the foot has "From a folder…", a button drawn as a link, at its left and Cancel at its right');
eq(await J(a, `(() => { const r = document.querySelector('#al-rows'); const d = document.getElementById('dlg').getBoundingClientRect(); const f = document.querySelector('#ao-add-panel .dlg-foot').getBoundingClientRect(); return [getComputedStyle(r).overflowY, f.bottom <= d.bottom && f.bottom <= window.innerHeight]; })()`), ['auto', true],
  'in the dialog the rows scroll inside themselves, so the foot stays in sight');
eq([LS.hits.length, studio.kinds('pick').length], [1, 0], 'and the list is opened with nothing asked of the stand-in (the board read it a moment ago) and no folder dialog opened');
await fromFolder(a);
await until(a, `/The folder dialog is open on Studio Mac/.test(document.querySelector('#ao-pick-state')?.textContent ?? '')`, 'the page says the folder dialog is open on the computer');
eq(studio.kinds('pick').length, 1, 'with one computer "From a folder…" has already asked for its folder dialog: one `pick`, no second press');
eq(studio.kinds('pick')[0].payload?.for, 'addon', 'and the pick says what it is for: the computer is handed `for: "addon"`, so its dialog can say so');
ok(await a.evalJs(`document.querySelector('#ao-pick').disabled && /^Choose folder…$/.test(document.querySelector('#ao-pick').textContent.trim())`), 'Take a desk\'s own button, "Choose folder…", held while the dialog is open');
await until(a, `!!document.querySelector('#ao-ask')`, 'the chosen folder is read and the ask is drawn');
eq(studio.ops('read').map((p) => p.path), ['/Users/dana/addons/jira'], 'the board asked that computer to read the chosen folder');
eq(await J(a, `[document.querySelector('#ao-ask-name').textContent, document.querySelector('#ao-ask-by').textContent, document.querySelector('#ao-ask-sum').textContent]`),
  ['Jira', 'by Dana Reyes · 0.3.1', 'Find, file and move Jira issues from your floors.'], 'the ask: its name, "by <author> · <version>", the author\'s summary');
const DOES = ['Runs a program on this computer', 'Adds tools for your agents', 'Says it connects to atlassian.net, views.localhost', 'Adds a window'];
eq(await J(a, `[...document.querySelectorAll('#ao-ask-does li')].map((l) => l.textContent)`), DOES, 'what it does, in the board\'s words and order, its sites on one line');
ok(await a.evalJs(`!!document.querySelector('#ao-ask .ask-h .ao-ic.big img[src^="data:image/svg+xml"]')`), 'its icon is drawn at 40 as an <img>, so nothing in it runs');
ok(!(await has(a, '#ao-ask-floors')), 'with one floor on the board no floors are drawn');
eq(await J(a, `[...document.querySelectorAll('#ao-ask .dlg-foot button')].map((b) => [b.textContent, b.disabled])`), [['Cancel', false], ['Add', false]], 'Cancel and Add');
await both(a, 'ask-one-floor', '#dlg');
await pressed(a, '#ao-add-yes');
await until(a, `!document.getElementById('dlg').open && !!document.querySelector('#ao-jira.open')`, 'Add closes the ask and the new row is there, open');
let jira = await rowOf('jira');
eq([jira?.on, jira?.floors, jira?.all_floors], [true, ['site-rebuild'], false], 'added, on, and on the board\'s one floor');
ok(await a.evalJs(`document.querySelector('#ao-sw-jira').checked`), 'its switch is on');
await until(a, `document.activeElement?.id === 'ao-in-jira-site'`, 'the setting it needs has the focus');
await lineIs(a, 'jira', 'Needs its Site');
ok(await a.evalJs(`document.querySelector('#ao-ln-jira').classList.contains('warn')`), 'the row says "Needs its Site", in caution');
eq(await text(a, '#set-addons .bld-total'), '1', 'and the heading has its total');
ok(await a.evalJs(`!!document.querySelector('#ao-jira .ao-ic img[src^="data:image/svg+xml"]')`), 'the row\'s icon is an <img> on its tile');

/* ---------- its settings ---------- */

console.log('\nan open row: its settings');
eq(await bodyParts(a, 'jira'), ['Site', 'API token', 'Limit', 'Mode', 'Verbose', 'What it does', 'ao-ft'], 'settings in the manifest\'s order, what it does, the foot; no Floors with one floor');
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
eq(await baseOf(a, 'label[for="ao-in-jira-token"]'), await baseOf(a, '#ao-saved-jira-token'), 'the label of a field with a link under it stands on the baseline of the field\'s own words ("API token" beside "Saved")');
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
eq([await a.evalJs(`document.querySelector('#ao-sw-jira').checked`), (await rowOf('jira')).on, await a.evalJs(`document.querySelector('#ao-body-jira').firstElementChild.id`), await has(a, '#ao-note-jira-mode')], [true, true, 'ao-note-jira', false],
  'the switch not taken goes back, with the same line at the top of the open row; and that press put the line before it away');
await pressed(a, '#ao-press-jira');
await until(a, `!document.querySelector('#ao-body-jira')`, 'the row is closed');
await answerNext(a, '/api\\/addons\\/set/', 409, refusedAs('no_host', { computer: 'Studio Mac' }));
await a.press('#ao-sw-jira');
await lineIs(a, 'jira', "Not saved. Studio Mac isn't connected.");
eq([await tone(a, 'jira'), await a.evalJs(`document.querySelector('#ao-sw-jira').checked`)], ['note', true], 'on a closed row the line is the row\'s own, in the text\'s ink, and the switch is back');
await pressed(a, '#ao-press-jira');
await lineIs(a, 'jira', 'site-rebuild');
ok(true, 'and at the next press the row\'s line is its own again');
eq(await J(a, `[...document.querySelectorAll('#ao-body-jira .ao-does li')].map((l) => l.textContent)`), DOES, 'the open row says what it does, the same lines');
eq(await J(a, `[document.querySelector('#ao-by-jira').textContent, document.querySelector('#ao-by-jira a')?.getAttribute('href'), document.querySelector('#ao-rm-jira').textContent, document.querySelector('#ao-rm-jira').className]`),
  ['0.3.1 · by Dana Reyes', 'https://example.com/dana', 'Remove', 'hp-btn dg'], 'the foot: "0.3.1 · by Dana Reyes" with the author\'s link, and Remove in the quiet danger style');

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
eq([await J(a, `window.__opened.at(-1)`), await J(w, `[window.name, window.opener !== null]`)], [['./addon?id=jira', 'orch-addon-jira', 'width=900,height=700'], ['orch-addon-jira', true]],
  'asked for as a window of its own, named for the add-on, 900 × 700');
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
eq(Object.keys(init.init).sort(), ['addon', 'agent', 'api', 'colors', 'floor', 'floors', 'fonts', 'orch', 'theme', 'type'], 'init carries every name the contract freezes');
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
ok(!(await has(w, '#vw-cover')) && !(await w.evalJs(`document.querySelector('#vw-frame').classList.contains('under')`)), 'checking for more than a second: "Checking…" in the bar, and still no cover');
await studio.says('jira', { code: 'ok' });
await until(w, `!document.querySelector('#vw-cover') && !document.querySelector('#vw-frame').classList.contains('under')`, 'put right, the cover lifts by itself');
ok(true, 'put right, the cover lifts by itself');

console.log('\na view that is not seen opens nothing, and one that is off is not run');
// The fixture view asks for its named site and for another, every 300 ms, with nobody pressing anything in it.
await w.evalJs(`window.__realOpen = window.open; window.__left = []; window.open = (...x) => { window.__left.push(x[0]); return null; }; 'ok'`);
mark = studio.reports.length;
studio.order({ do: 'open-every', urls: [NAMED, OTHER], ms: 300 });
await waitFor(() => studio.reported('opening-every', mark).length === 1, 'the view is asking on a timer', 20000);
for (const [state, said] of [[{ code: 'needs_setting', field: 'token' }, 'Jira needs its API token.'], [{ code: 'refused', field: 'token' }, "Jira's API token was refused."]]) {
  await studio.says('jira', state);
  await coverIs(w, said);
  // A press in the window, on its bar: for some seconds the browser counts the page as pressed, which is all a link needs when no cover is up.
  await w.press('#vw-bar');
  await sleep(1500);
  eq([await J(w, 'window.__left'), await has(w, '#vw-ask'), await has(w, '#vw-frame')], [[], false, true],
    `under the cover "${said}" the view's frame is kept, and an \`open\` it sends is not acted on: no window, and no question in the bar, though the page has just been pressed`);
}
await studio.says('jira', { code: 'ok' });
await until(w, `!document.querySelector('#vw-cover') && !!document.querySelector('#vw-frame') && !document.querySelector('#vw-frame').classList.contains('under')`, 'the cover lifts');
await w.press('#vw-bar');
await until(w, `window.__left.length > 0 && !!document.querySelector('#vw-ask')`, 'with the cover gone the view\'s messages are acted on', 15000);
eq([[...new Set(await J(w, 'window.__left'))], await text(w, '#vw-ask')], [[NAMED], 'Open other.localhost?'], 'with the cover gone the same messages are acted on: its named site is opened, and the other one is asked about in the bar');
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
await until(w, `!document.querySelector('#vw-cover') && !document.querySelector('#vw-frame')?.classList.contains('under')`, 'the view is shown again');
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
await until(w, `!document.querySelector('#vw-cover') && !document.querySelector('#vw-frame')?.classList.contains('under')`, 'and it is shown');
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
eq((await bodyParts(a, 'jira')).slice(5, 7), ['Floors', 'What it does'], 'between its settings and what it does');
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
  'a floor that is not taken goes back, with the line at the top of the open row (the answer given by the check)');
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
await until(w, `!!document.querySelector('#vw-floor') && !document.querySelector('#vw-frame')?.classList.contains('under')`, 'reloaded, the bar has the floor picker');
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
eq([await tone(a, 'jira'), await has(a, '#ao-act-jira')], ['warn', false], 'a needed setting it cannot name: "Needs a setting", caution, and no action');
await shootState('needs-a-setting');
await studio.says('jira', { code: 'secret_waiting', field: 'token' });
await lineIs(a, 'jira', "Can't read its saved API token");
eq([await tone(a, 'jira'), await acts(a, 'jira'), (await bodyParts(a, 'jira'))[0], await a.evalJs(`document.querySelector('#ao-rep-jira-token').disabled`), await text(a, '#ao-saved-jira-token')], ['', ['Try again'], 'ao-act', true, 'Saved'],
  'a saved secret that cannot be read: "Can\'t read its saved API token", muted, with Try again first in the open row; the field still reads "Saved" and Replace is held');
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
eq([await tone(a, 'jira'), await acts(a, 'jira'), (await bodyParts(a, 'jira')).slice(0, 2)], ['bad', ['Try again', 'It said: Error: connect ECONNREFUSED 127.0.0.1:443'], ['ao-act', 'Site']],
  'the check failed: "Isn\'t answering" in --block; Try again, with its last line "It said: …" beside it, is first in the open row, above the settings');
await shootState('not-answering');
// A Try again its computer does not answer (35 s on the board: the answer is given by the check).
await answerNext(a, '/api\\/addons\\/check/', 504, refusedAs('addon_host_silent'));
await pressed(a, '#ao-check-jira');
await until(a, `document.querySelector('#ao-unheard-jira')?.textContent === "Studio Mac didn't answer. Try again."`, 'the row says the computer did not answer');
eq([await acts(a, 'jira'), await has(a, '#ao-said-jira'), await inText(a, '#ao-unheard-jira'), await a.evalJs(`document.querySelector('#ao-check-jira').disabled`), await line(a, 'jira')], [['Try again', "Studio Mac didn't answer. Try again."], false, true, false, "Isn't answering"],
  'Try again with no answer: "Studio Mac didn\'t answer. Try again." beside the button, in the place of "It said: …" and in the text\'s ink (the answer given by the check)');
await shootState('try-again-unanswered');
await a.press('#ao-f-jira--does');
await until(a, `!document.querySelector('#ao-unheard-jira') && !!document.querySelector('#ao-said-jira')`, 'at the next press it goes, and "It said: …" is back');
ok(true, 'at the next press it goes, and "It said: …" is back');
// Failed some other way (designer, 19467): the same place, its own words.
await answerNext(a, '/api\\/addons\\/check/', 500, {});
await pressed(a, '#ao-check-jira');
await until(a, `document.querySelector('#ao-unheard-jira')?.textContent === "That didn't work. Try again."`, 'the row says the press did not work');
eq([await acts(a, 'jira'), await has(a, '#ao-said-jira'), await inText(a, '#ao-unheard-jira'), await a.evalJs(`document.querySelector('#ao-check-jira').disabled`), await line(a, 'jira')], [['Try again', "That didn't work. Try again."], false, true, false, "Isn't answering"],
  'Try again that fails some other way, in a row: "That didn\'t work. Try again." beside the button, where the unanswered line goes, in the text\'s ink (the answer given by the check: a 500)');
await shootState('try-again-failed');
await a.press('#ao-f-jira--does');
await until(a, `!document.querySelector('#ao-unheard-jira') && !!document.querySelector('#ao-said-jira')`, 'at the next press it goes too');
await studio.says('jira', { code: 'refused', field: 'token' });
await lineIs(a, 'jira', 'API token was refused');
await until(a, `!!document.querySelector('#ao-ok-jira-token')`, 'the refused key\'s field goes to Replace in the open row');
eq([await tone(a, 'jira'), await a.evalJs(`document.querySelector('#ao-in-jira-token').value`), await has(a, '#ao-saved-jira-token'), await has(a, '#ao-act-jira')], ['warn', '', false, false],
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
eq([await tone(a, 'jira'), await has(a, '#ao-act-jira'), await text(a, '#ao-saved-jira-token')], ['warn', false, 'Saved'], 'refused with no field named: "Its settings were refused", caution, and no action');
await studio.says('jira', { code: 'unreachable', host: 'northwind.atlassian.net' });
await lineIs(a, 'jira', "Can't reach northwind.atlassian.net");
eq(await tone(a, 'jira'), '', 'the service away: "Can\'t reach <host>", muted');
await shootState('unreachable');
await studio.says('jira', { code: 'unreachable' });
await lineIs(a, 'jira', "Can't reach its service");
ok(true, 'with no host it can name: "Can\'t reach its service"');
await studio.says('jira', { code: 'missing' });
await lineIs(a, 'jira', 'Its files are missing');
eq([await tone(a, 'jira'), await bodyParts(a, 'jira'), await acts(a, 'jira'), await text(a, '#ao-by-jira'), await a.evalJs(`document.querySelector('#ao-jira .ao-row .ao-ic').textContent + '|' + !!document.querySelector('#ao-jira .ao-row .ao-ic img')`)],
  ['warn', ['ao-act', 'Floors', 'ao-ft'], ['Add again…'], '', 'J|false'], 'its files gone: "Its files are missing"; the open row is "Add again…" first, then Floors and the foot, with the letter tile and no version');
await shootState('missing');
studio.pick = { mode: 'cancelled', delay: 700 };
const picks = studio.kinds('pick').length;
await pressed(a, '#ao-again-jira');
await waitFor(() => studio.kinds('pick').length === picks + 1, 'Add again… opens the folder picker');
await until(a, `!document.getElementById('dlg').open`, 'its dialog closed with nothing chosen, nothing is left standing');
ok(true, '"Add again…" opens the folder picker; closed with nothing chosen, nothing is left standing');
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
eq([await tone(a, 'jira'), await has(a, `#ao-act-jira`), await a.evalJs(`document.querySelector('#ao-rep-jira-token').disabled`), await a.evalJs(`document.querySelector('#ao-add').disabled`)], ['', false, true, false],
  'its computer away: "Waiting for Studio Mac", muted, no action; Replace is held, and the + is not');
await shootState('waiting-host');
await forward(w);
await barIs(w, 'Waiting for Studio Mac');
eq(await J(w, `(() => { const l = document.querySelector('#vw-line'); const p = document.querySelector('#vw-floor'); return [!!document.querySelector('#vw-cover'), document.querySelector('#vw-frame').classList.contains('under'), l.nextElementSibling?.id ?? null, Math.round(p.getBoundingClientRect().left - l.getBoundingClientRect().right)]; })()`),
  [false, false, 'vw-floor', 9], 'in its window that covers nothing either: the bar says "Waiting for Studio Mac" straight before the floor picker');
await both(w, 'window-bar-line-picker');
await a.front();
await pressed(a, '#ao-add');
await until(a, `document.getElementById('dlg').open && document.querySelector('#ao-cannot-0')?.textContent === 'Waiting for Studio Mac'`, 'the + says it is waiting for the computer');
eq(await J(a, `[document.querySelector('#ao-add-panel h3').textContent, [...document.querySelectorAll('#ao-cannot > *')].map((l) => l.textContent), [...document.querySelectorAll('#ao-add-panel .dlg-foot button')].map((b) => b.textContent)]`), ['Add an add-on', ['Waiting for Studio Mac'], ['Cancel']],
  'the + with its computer away: "Waiting for Studio Mac", one line for the one computer, and Cancel');
await both(a, 'add-computer-away', '#dlg');
// Back, but as a host from before add-ons: it registers without `addons`.
studio.addons = 0;
studio.last = 0;
studio.away = false;
await lineIs(a, 'jira', 'Studio Mac needs an update', 15000);
await until(a, `document.querySelector('#ao-cannot-0')?.textContent === 'Studio Mac needs an update.'`, 'the panel\'s line follows the computer', 15000);
eq(await J(a, `[...document.querySelectorAll('#ao-cannot > *')].map((l) => l.textContent)`), ['Studio Mac needs an update.'], 'back as a computer from before add-ons, the panel\'s line becomes "Studio Mac needs an update." by itself');
const footOf = () => J(a, `(() => { const f = document.querySelector('#ao-add-panel .dlg-foot'); const b = [...f.querySelectorAll('button')]; const fr = f.getBoundingClientRect(); return [b.map((x) => x.textContent), Math.round(b[0].getBoundingClientRect().left - fr.left), Math.round(fr.right - b.at(-1).getBoundingClientRect().right), b[0].dataset.ao]; })()`);
if (CONTAINER) {
  await waitFor(async () => (await api('/api/state')).body?.update?.host?.name === 'Studio Mac', 'the board names Studio Mac as the computer its own update reaches');
  await until(a, `!!document.querySelector('#ao-cannot-upd')`, 'the panel gains Check for updates', 15000);
  eq(await footOf(), [['Check for updates', 'Cancel'], 0, 0, 'update'], 'where the panel says a computer needs an update and this board\'s own update is that computer\'s, Check for updates is at the foot\'s left, Cancel at its right');
}
await both(a, 'add-computer-old', '#dlg');
await pressed(a, '#ao-add-cancel');
await until(a, `!document.getElementById('dlg').open`, 'Cancel closes it');
if (CONTAINER) {
  await waitFor(async () => (await api('/api/state')).body?.update?.host?.name === 'Studio Mac', 'the board names Studio Mac as the computer its own update reaches');
  await a.evalJs(`document.getElementById('refresh-now').click()`);
  await until(a, `!!document.querySelector('#ao-act-jira')`, 'the row has its action', 15000);
  eq([await tone(a, 'jira'), await acts(a, 'jira'), (await bodyParts(a, 'jira'))[0]], ['warn', ['Check for updates'], 'ao-act'],
    'a host too old: "Studio Mac needs an update", caution; Check for updates is there, first in the open row, because this board\'s own update is that computer\'s');
  await shootState('host-old');
  // The same computer, no longer the one beside this board: the check would update another.
  studio.container = null;
  studio.last = 0;
  await waitFor(async () => (await api('/api/state')).body?.update?.host === null, 'the board no longer names that computer as its own');
  await a.evalJs(`document.getElementById('refresh-now').click()`);
  await until(a, `!document.querySelector('#ao-act-jira')`, 'the button goes', 15000);
  eq([await line(a, 'jira'), await has(a, '#ao-act-jira')], ['Studio Mac needs an update', false], 'for a computer that check would not update there is no button: the line names the computer');
  await shootState('host-old-another');
  await pressed(a, '#ao-add');
  await until(a, `document.querySelector('#ao-cannot-0')?.textContent === 'Studio Mac needs an update.'`, 'the + says that computer needs an update');
  await sleep(600);
  eq((await footOf()).slice(0, 1), [['Cancel']], 'and the panel has no Check for updates either: under the row\'s own test, that check would update another computer');
  await pressed(a, '#ao-add-cancel');
  await until(a, `!document.getElementById('dlg').open`, 'Cancel closes it');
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
  studio.pick = { mode: 'chosen', path: '/Users/dana/addons/trello', delay: 300 };
  await pressed(a, '#ao-add');
  await fromFolder(a);
  await until(a, `!!document.querySelector('#ao-ask')`, 'the ask for an add-on on that computer');
  eq(await firstDoes('#ao-ask-does li'), 'Runs a program on Studio Mac', 'and so does the ask, where a person agrees to it: "Runs a program on Studio Mac"');
  await both(a, 'one-computer-not-this-ask', '#dlg');
  await cancelOut(a);
  await until(a, `!document.getElementById('dlg').open`, 'Cancel leaves the ask, and Cancel in the list closes');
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
eq([await tone(a, 'jira'), await a.evalJs(`document.querySelector('#ao-sw-jira').disabled`), await acts(a, 'jira'), (await bodyParts(a, 'jira'))[0]], ['warn', true, ['Check for updates'], 'ao-act'],
  'needing a newer board: "Needs Orchestratinator 9.1", caution, the switch held, and Check for updates first in the open row');
await shootState('needs-board');
await forward(w);
await coverIs(w, 'Jira needs Orchestratinator 9.1.');
eq(await cover(w), ['Jira needs Orchestratinator 9.1.', 'Open Settings'], 'in its window: "Jira needs Orchestratinator 9.1." with Open Settings');
await both(w, 'window-cover-needs-board');
await a.front();
db.prepare(`UPDATE addons SET manifest = ? WHERE id = 'jira'`).run(JSON.stringify(man));
await lineIs(a, 'jira', '2 floors', 15000);

/* ---------- a folder that cannot be added ---------- */

console.log('\na folder that cannot be added: one line under the picker');
const S = studio;
const refusal = () => text(a, '#ao-refusal');
const choose = async (path, first = false) => {
  S.pick = { mode: 'chosen', path, delay: 300 };
  if (first) { await pressed(a, '#ao-add'); await fromFolder(a); } else await pressed(a, '#ao-pick');
};
await choose('/Users/dana/addons/empty', true);
await until(a, `!document.querySelector('#ao-refusal').hidden`, 'a refusal is said');
eq(await refusal(), "There's no add-on in that folder.", 'no manifest: "There\'s no add-on in that folder."');
ok(await a.evalJs(`document.getElementById('dlg').open && !document.querySelector('#ao-pick').disabled && document.querySelector('#ao-refusal').previousElementSibling.classList.contains('desk-pick')`), 'said under the picker, which is still there to choose again');
ok(await inText(a, '#ao-refusal'), 'in the text\'s own ink, not muted: it is the only thing that says why nothing happened');
await both(a, 'add-refused', '#dlg');
S.readAnswer = () => ({ ok: false, error: 'addon_invalid', detail: 'version is not three numbers, as in 1.2.3.' });
await choose('/Users/dana/addons/broken');
await until(a, `/can't be read/.test(document.querySelector('#ao-refusal').textContent)`, 'an invalid manifest is said');
eq(await refusal(), "That add-on can't be read: version is not three numbers, as in 1.2.3.", 'not valid: "That add-on can\'t be read: <the validator\'s first fault>."');
S.readAnswer = null;
await choose('/Users/dana/addons/too-new');
await until(a, `/or later/.test(document.querySelector('#ao-refusal').textContent)`, 'a newer board needed is said');
eq(await J(a, `[document.querySelector('#ao-refusal span').textContent, [...document.querySelectorAll('#ao-refusal button')].map((b) => b.textContent)]`), ['Newer needs Orchestratinator 9.1 or later.', ['Check for updates']],
  'needs a newer board: "<name> needs Orchestratinator 9.1 or later." with Check for updates');
await choose('/Users/dana/addons/same-name');
await until(a, `/already added/.test(document.querySelector('#ao-refusal').textContent)`, 'a taken name is said');
eq(await refusal(), 'An add-on called Jira is already added.', 'another add-on has that name: "An add-on called Jira is already added."');
S.readAnswer = () => ({ ok: false, error: 'addon_invalid' });
await choose('/Users/dana/addons/broken');
await until(a, `document.querySelector('#ao-refusal').textContent.trim() === "That add-on can't be read."`, 'an invalid manifest with no fault to quote');
ok(true, 'not valid, with no fault it can quote: "That add-on can\'t be read."');
S.readAnswer = () => ({ ok: false, error: 'addon_host_cannot' });
await choose('/Users/dana/addons/jira-copy');
await until(a, `document.querySelector('#ao-refusal').textContent.trim() === "Studio Mac can't run add-ons."`, 'a computer that runs no add-ons');
ok(true, 'its computer says it runs no add-ons: "Studio Mac can\'t run add-ons."');
S.readAnswer = null;
// The board's other answers, given to the page in the contract's shape (see the head of this file).
const ADD_GIVEN = [
  [504, refusedAs('addon_host_silent'), "Studio Mac didn't answer. Try again."],
  [409, refusedAs('no_host', { computer: 'Studio Mac' }), "Studio Mac isn't connected."],
  [409, refusedAs('host_old', { computer: 'Studio Mac' }), 'Studio Mac needs an update.'],
  [500, {}, "That didn't work. Try again."],
];
const addSaid = [];
for (const [status, body] of ADD_GIVEN) {
  const reads = await asked(a, '/api\\/addons\\/read/');
  await answerNext(a, '/api\\/addons\\/read/', status, body);
  await choose('/Users/dana/addons/jira-copy');
  await until(a, `window.__asked.filter((x) => /api\\/addons\\/read/.test(x)).length === ${reads + 1} && !document.querySelector('#ao-refusal').hidden && !document.querySelector('#ao-pick').disabled`, 'the read is answered and a line is drawn');
  addSaid.push(await refusal());
}
eq(addSaid, ADD_GIVEN.map(([, , want]) => want), 'under the picker each other answer of the board\'s has its own line, with the computer\'s name (the answers given by the check: a computer that says nothing, one not connected, one too old, anything else)');
// A folder that changes between the ask and Add.
const TRELLO_AT = '/Users/dana/addons/trello';
await choose(TRELLO_AT);
await until(a, `!!document.querySelector('#ao-ask-floors')`, 'the ask for a folder that is about to change');
const trelloWas = FOLDERS[TRELLO_AT];
FOLDERS[TRELLO_AT] = { manifest: { ...TRELLO, id: 'trello-since' } };
await pressed(a, '#ao-ask-fl input[data-floor="mobile-app"]');
await pressed(a, '#ao-add-yes');
await until(a, `document.querySelector('#ao-refusal')?.textContent.trim() === 'That folder has changed. Choose it again.'`, 'a changed folder is said');
ok(await has(a, '#ao-pick') && !(await has(a, '#ao-ask')) && (await rowOf('trello')) === null && (await rowOf('trello-since')) === null, 'a folder changed since it was read: nothing is added, and the picker is back with "That folder has changed. Choose it again."');
FOLDERS[TRELLO_AT] = trelloWas;

console.log('\nthe same id again: Replace');
await choose('/Users/dana/addons/jira');
await until(a, `!!document.querySelector('#ao-ask')`, 'the ask opens for an id already added');
eq([await J(a, `[...document.querySelectorAll('#ao-ask .dlg-foot button')].map((b) => [b.textContent, b.disabled])`), await has(a, '#ao-ask-floors')], [[['Cancel', false], ['Replace', false]], false], 'no refusal: the ask reads Replace in place of Add, and draws no floors');
await pressed(a, '#ao-add-yes');
await until(a, `!document.getElementById('dlg').open`, 'Replace closes it');
jira = await rowOf('jira');
eq([jira.floors.slice().sort(), jira.settings.find((s) => s.key === 'site').value, jira.settings.find((s) => s.key === 'token').set, (await api('/api/addons')).body.addons.map((x) => x.id)], [['data-pipeline', 'site-rebuild'], 'northwind.atlassian.net', true, ['jira']],
  'the row keeps its place, its floors, its settings and, from the same folder, its secret');

console.log('\nadding with several floors: nothing ticked');
await choose('/Users/dana/addons/trello', true);
await until(a, `!!document.querySelector('#ao-ask-floors')`, 'the ask has Floors');
eq(await J(a, `[...document.querySelectorAll('#ao-ask-fl label')].map((l) => [l.textContent.trim(), l.querySelector('input').checked])`), [['All floors', false], ['data-pipeline', false], ['docs-site', false], ['mobile-app', false], ['site-rebuild', false]],
  'with four floors the ask lists them under "All floors", and nothing is ticked beforehand');
eq(await J(a, `[...document.querySelectorAll('#ao-ask .dlg-foot button')].map((b) => [b.textContent, b.disabled])`), [['Cancel', false], ['Choose a floor', true]], 'with none ticked the button is disabled and reads "Choose a floor"');
eq(await J(a, `[...document.querySelectorAll('#ao-ask-does li')].map((l) => l.textContent)`), ['Runs a program on this computer', 'Adds tools for your agents', "Doesn't say which sites it connects to"], 'a program that names no site: the silence is said');
ok(await a.evalJs(`document.querySelector('#ao-ask .ao-ic.big').textContent === 'T' && !document.querySelector('#ao-ask .ao-ic.big img')`), 'with no icon, the tile is the name\'s first letter');
await both(a, 'ask-four-floors-none', '#dlg');
await pressed(a, '#ao-ask-fl input[data-floor="mobile-app"]');
await until(a, `document.querySelector('#ao-add-yes').textContent === 'Add' && !document.querySelector('#ao-add-yes').disabled`, 'one ticked: Add');
await both(a, 'ask-four-floors-one', '#dlg');
await pressed(a, '#ao-ask-fl-all');
await until(a, `[...document.querySelectorAll('#ao-ask-fl input[data-floor]')].every((i) => i.checked && i.disabled)`, '"All floors" is one click');
await pressed(a, '#ao-ask-fl-all');
await pressed(a, '#ao-add-yes');
await until(a, `!document.getElementById('dlg').open && !!document.querySelector('#ao-trello.open')`, 'added, the new row is open');
const trello = await rowOf('trello');
eq([trello.floors, trello.all_floors, await line(a, 'trello'), await has(a, '#ao-body-jira')], [['mobile-app'], false, 'mobile-app', false], 'it is on the one floor ticked, its line names that floor, and one row is open at a time');
eq((await api('/api/addons')).body.addons.map((x) => x.id), ['jira', 'trello'], 'rows are in the order they were added');

/* ---------- Remove ---------- */

console.log('\nRemove asks in place');
await pressed(a, '#ao-rm-trello');
await until(a, `!!document.querySelector('#ao-ask-trello')`, 'the foot asks');
eq(await J(a, `[document.querySelector('#ao-ask-trello').textContent, ...[...document.querySelectorAll('#ao-ft-trello button')].map((b) => b.textContent + '/' + b.className)]`), ['Remove Trello?', 'Cancel/hp-btn', 'Remove/hp-btn dg'], 'with nothing saved: "Remove Trello?", Cancel and Remove');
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
await pressed(a, '#ao-rm-yes-trello');
await until(a, `document.querySelector('#ao-ask-trello')?.textContent === 'Not removed. Try again.'`, 'the foot says it was not removed');
eq([await J(a, `[...document.querySelectorAll('#ao-ft-trello button')].map((b) => [b.textContent, b.disabled])`), (await rowOf('trello')) !== null, await inText(a, '#ao-ask-trello')], [[['Cancel', false], ['Remove', false]], true, true],
  'a Remove that is not taken: "Not removed. Try again." in the question\'s place, in the text\'s ink, with Cancel and Remove still there (the answer given by the check)');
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

console.log('\ntwo computers: + asks which, and the computer is named');
const mini = makeHost('mini', 'Mac mini', { dialog: false });
await waitFor(async () => (await api('/api/addons')).body.can_add.length === 2, 'the board lists two computers');
await lineIs(a, 'jira', '2 floors on Studio Mac', 15000);
ok(true, 'with two computers the row names its own: "2 floors on Studio Mac"');
if (!(await has(a, '#ao-body-jira'))) await pressed(a, '#ao-press-jira');
eq(await text(a, '#ao-body-jira .ao-does li'), CONTAINER ? 'Runs a program on this computer' : 'Runs a program on Studio Mac', CONTAINER
  ? 'what it does still says "Runs a program on this computer": with two computers this one is still the one the page is looked at on'
  : 'and so does what it does: "Runs a program on Studio Mac"');
const picks2 = S.kinds('pick').length;
await pressed(a, '#ao-add');
await fromFolder(a);
await until(a, `!!document.querySelector('#ao-host') && document.querySelectorAll('#ao-dirs .dir-row').length > 0`, 'the + asks which computer');
eq(await J(a, `[document.querySelector('#ao-add-panel .field > span').textContent, [...document.querySelectorAll('#ao-host option')].map((o) => o.textContent), document.querySelector('#ao-host').selectedOptions[0].textContent, !!document.querySelector('#ao-pick')]`),
  ['Host', ['Mac mini', 'Studio Mac'], 'Mac mini', false], 'Take a desk\'s own computer picker, in the board\'s order, and nothing chosen for the person beyond the first');
eq(await J(a, `[[...document.querySelectorAll('#ao-crumbs .crumb')].map((c) => c.textContent), [...document.querySelectorAll('#ao-dirs .dir-row')].map((r) => r.textContent.trim())]`), [['dana'], ['addons']], 'a computer with no folder dialog lists its folders on the page, as Take a desk draws them for such a host');
const hostIs = (id) => a.evalJs(`(() => { const s = document.querySelector('#ao-host'); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
await hostIs('studio');
await until(a, `!!document.querySelector('#ao-pick')`, 'the other computer has a folder dialog');
await sleep(700);
eq([await a.evalJs(`document.querySelector('#ao-pick').textContent.trim()`), await has(a, '#ao-dirs'), S.kinds('pick').length], ['Choose folder on Studio Mac…', false, picks2], 'a computer with one: the button names the computer, and with two computers no dialog opens until it is pressed');
await both(a, 'add-two-computers', '#dlg');
await hostIs('mini');
await until(a, `document.querySelectorAll('#ao-dirs .dir-row').length > 0`, 'back on the computer with no folder dialog');
await a.press('#ao-dirs .dir-row');
await until(a, `document.querySelectorAll('#ao-dirs .dir-row').length > 3`, 'into addons');
await sleep(600);
ok(await a.evalJs(`document.querySelector('#ao-refusal').hidden`), 'a folder with folders inside is walked through without a word');
await both(a, 'add-list', '#dlg');
const rowAt = async (name) => { await a.evalJs(`[...document.querySelectorAll('#ao-dirs .dir-row')].find((r) => r.textContent.trim() === ${JSON.stringify(name)}).scrollIntoView({ block: 'center' })`); return J(a, `(() => { const r = [...document.querySelectorAll('#ao-dirs .dir-row')].find((x) => x.textContent.trim() === ${JSON.stringify(name)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`); };
// A program on the other computer: the ask names it.
await a.press(await rowAt('trello'));
await until(a, `!!document.querySelector('#ao-ask')`, 'a program\'s folder on the second computer is read: the ask');
eq(await J(a, `[...document.querySelectorAll('#ao-ask-does li')].map((l) => l.textContent)`), ['Runs a program on Mac mini', 'Adds tools for your agents', "Doesn't say which sites it connects to"], 'a program for a computer that is not this one names it in the ask: "Runs a program on Mac mini"');
await both(a, 'ask-on-another-computer', '#dlg');
await pressed(a, '#ao-add-cancel');
await until(a, `!!document.querySelector('#ao-add-panel.al') && !document.querySelector('#ao-ask')`, 'Cancel in the ask goes back to the list');
eq(await J(a, `[document.getElementById('dlg').open, document.querySelector('#ao-host').value, !!document.querySelector('#al-folder')]`), [true, 'mini', true], 'Cancel in the ask means "not this one": it goes back to the list, with Host as it was left');
await fromFolder(a);
await until(a, `!!document.querySelector('#ao-host') && document.querySelectorAll('#ao-dirs .dir-row').length > 0`, '"From a folder…" again');
await a.press('#ao-dirs .dir-row');
await until(a, `document.querySelectorAll('#ao-dirs .dir-row').length > 3`, 'into addons');
await sleep(600);
await a.press(await rowAt('folder-viewer'));
await until(a, `!!document.querySelector('#ao-ask')`, 'the folder opened is read, and it is an add-on: the ask');
eq([mini.ops('read').map((p) => p.path).at(-1), await J(a, `[...document.querySelectorAll('#ao-ask-does li')].map((l) => l.textContent)`), await has(a, '#ao-ask-floors'), await text(a, '#ao-add-yes')], ['/Users/dana/addons/folder-viewer', ['Adds a window'], false, 'Add'],
  'read on the computer chosen; a window for the whole board asks for no floors');
await pressed(a, '#ao-add-yes');
await until(a, `!document.getElementById('dlg').open && !!document.querySelector('#ao-folder-viewer.open')`, 'added on the second computer');
const fv = await rowOf('folder-viewer');
eq([fv.host_id, fv.computer, await line(a, 'folder-viewer'), await bodyParts(a, 'folder-viewer')], ['mini', 'Mac mini', '', ['What it does', 'ao-ft']], 'an add-on with no tools for agents has an empty line, and an open row with no settings and no Floors');

/* ---------- the header with several views ---------- */

console.log('\nthe header with two or more views: the popout');
await a.front();
const addQuick = async (host, path, floors = undefined) => {
  const r = await api('/api/addons/read', { host_id: host.id, path });
  if (r.status !== 200) throw new Error(`could not read ${path}: ${JSON.stringify(r.body)}`);
  const ad = await api('/api/addons/add', { host_id: host.id, path, ...(floors === undefined ? {} : { floors }) });
  if (ad.status !== 200) throw new Error(`could not add ${path}: ${JSON.stringify(ad.body)}`);
};
await addQuick(S, '/Users/dana/addons/mute');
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
  await addQuick(S, '/Users/dana/addons/sample', ['site-rebuild']);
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
for (let i = 1; i <= 6; i++) await addQuick(S, `/Users/dana/addons/more-${i}`, i % 2 ? 'all' : ['site-rebuild']);
await addQuick(S, '/Users/dana/addons/trello', ['docs-site', 'mobile-app', 'data-pipeline']);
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
eq(await J(a, `[Math.round(document.querySelector('#ao-in-jira-verbose').getBoundingClientRect().left * 2) / 2, Math.round(document.querySelector('#ao-fl-jira-all').getBoundingClientRect().left * 2) / 2]`).then(([v, fl]) => v - fl), 0, 'the Verbose box stands in line with the Floors boxes under it');
const RULES = ['.ao-ft .hp-btn.dg:hover:not(:disabled)', '.hpop .hp-btn.dg:hover'];
eq(await J(a, `(() => { const want = ${JSON.stringify(RULES)}; const out = {}; for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch { continue; } for (const r of rules) if (want.includes(r.selectorText)) out[r.selectorText] = [r.style.getPropertyValue('color'), r.style.getPropertyValue('background')]; } return want.map((k) => out[k] ?? null); })()`),
  [['var(--on-block)', 'var(--block)'], ['var(--on-block)', 'var(--block)']], 'Remove under the pointer is --on-block on --block, in a row\'s foot and in the header\'s popouts');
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

console.log('\nthe desktop app\'s tab: the ask in the page\'s flow');
await tab.front();
// The app's side of a view's Open Settings: the tab's own address, naming the add-on.
await S.says('jira', { code: 'not_answering' });
await mini.says('folder-viewer', { code: 'missing' });
await tab.goto(`${base}/?settings=1&section=addons&addon=folder-viewer`);
await until(tab, `document.querySelectorAll('#ao-list > .ao').length === 10 && !!document.querySelector('#ao-list .ao.open')`, 'the tab lists the ten, one open', 15000);
eq([await J(tab, `[...document.querySelectorAll('#ao-list .ao.open')].map((r) => r.id)`), await tab.evalJs(`document.querySelector('#ao-jira').dataset.state`)], [['ao-folder-viewer'], 'not_answering'],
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
  [['hidden', 'visible'], ['ao-trello'], 'half-a-key', 'ao-in-trello-key', 'not_answering'],
  'the pane hidden and shown again with a row open (a real visibilitychange, 3.5 s past the read that follows): the same row is open, what was typed is in its field, and the focus is where it was, though a row before it in the list needs something too');
await tab.evalJs(`document.querySelector('#ao-in-trello-key').value = ''; 'ok'`);
await pressed(tab, '#ao-press-trello');
await until(tab, `!document.querySelector('#ao-list .ao.open')`, 'the row is closed by the person');
await away();
await back();
eq(await J(tab, `[...document.querySelectorAll('#ao-list .ao.open')].map((r) => r.id)`), ['ao-jira'], 'shown again with no row open, the first row in need opens by itself, as when the tab is first shown');
await S.says('trello', null);
await S.says('jira', { code: 'refused', field: 'token' });
await tab.goto(`${base}/?settings=1&section=addons`);
await until(tab, `document.querySelectorAll('#ao-list > .ao').length === 10 && document.activeElement?.id === 'ao-in-jira-token' && !!document.querySelector('#ao-ok-jira-token')`, 'the tab opens the row in need, its field focused', 15000);
ok(true, 'on the app\'s tab with no add-on named, the first row in need opens with its refused field on Replace, and that field has the focus');
await S.says('jira', null);
await lineIs(tab, 'jira', '2 floors on Studio Mac', 15000);
await pressed(tab, '#ao-no-jira-token');
await until(tab, `document.querySelectorAll('#ao-list > .ao').length === 10`, 'the tab lists the ten', 15000);
ok(await tab.evalJs(`document.querySelector('#ao-add').matches('.ibtn.add') && !document.querySelector('#ao-fold')`), 'with rows the + is the circled icon again, and there is still no fold');
eq(await tabBox(tab), TAB_BOX, 'and with rows the section stands where it did with none: 2 px over the heading, its edges at 28');
const lowest = (page) => page.evalJs(`Math.round(Math.max(...[...document.body.children].map((c) => c.getBoundingClientRect().bottom + window.scrollY)))`);
// Removed first, so the ask's own height is what grows the page.
for (const id of ['more-1', 'more-2', 'more-3', 'more-4', 'more-5', 'more-6', 'trello', 'mute', 'folder-viewer']) await api('/api/addons/remove', { id });
await until(tab, `document.querySelectorAll('#ao-list > .ao').length === 1`, 'one row left', 15000);
if (await has(tab, '#ao-body-jira')) await pressed(tab, '#ao-press-jira');
const h0 = await lowest(tab);
S.pick = { mode: 'chosen', path: '/Users/dana/addons/trello', delay: 300 };
await waitFor(async () => (await api('/api/addons')).body.can_add.length === 2, 'both computers are here');
await pressed(tab, '#ao-add');
await fromFolder(tab);
await until(tab, `!!document.querySelector('#set-ao-body #ao-host') && !document.querySelector('#ao-add-panel.al')`, 'on the page the picker stands in the list\'s place');
ok(!(await has(tab, '#ao-list')) && !(await tab.evalJs(`document.getElementById('dlg').open`)), 'the picker is drawn in place of the list, and no dialog is opened (the page has none)');
await tab.evalJs(`(() => { const s = document.querySelector('#ao-host'); s.value = 'studio'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
await pressed(tab, '#ao-pick');
await until(tab, `!!document.querySelector('#set-ao-body #ao-ask-floors')`, 'the ask is drawn in the page');
const h1 = await lowest(tab);
const flow = await J(tab, `(() => { const out = []; for (let e = document.querySelector('#ao-ask'); e && e !== document.body; e = e.parentElement) out.push(getComputedStyle(e).position); return [...new Set(out)]; })()`);
ok(flow.every((p) => p === 'static' || p === 'relative') && h1 > h0 + 100, `the ask is in the page's normal flow (never fixed or absolute), and the page grows with it: its lowest child went from ${h0} to ${h1} px`, JSON.stringify(flow));
eq(await J(tab, `[...document.querySelectorAll('#ao-ask .dlg-foot button')].map((b) => [b.textContent, b.disabled])`), [['Cancel', false], ['Choose a floor', true]], 'the same ask: Cancel, and "Choose a floor" until one is ticked');
ok(await tab.evalJs(`document.querySelector('#ao-add').disabled`), 'while the ask stands in the page the + is held');
eq(await tabBox(tab), TAB_BOX, 'and the same with the ask in the page');
await both(tab, 'tab-ask', '#set-page');
await cancelOut(tab);
await until(tab, `!!document.querySelector('#ao-list') && !document.querySelector('#ao-ask, #ao-add-panel')`, 'Cancel puts the rows back');
ok(await lowest(tab) <= h0 + 2, 'Cancel in the ask and then in the list puts the rows back, and the page is the height it was');
eq(await headAt(tab), headNone, 'and the tab\'s heading stands with one add-on where it stood with none: the same baseline for its words, in a row 30 px high at least');
await both(tab, 'tab-one', '#set-page');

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

/* ---------- the + with two computers, both away ---------- */

console.log('\nthe + with two computers, both away');
await a.front();
await openSettings(a);
await until(a, `!!document.querySelector('#ao-jira')`, 'the row is drawn');
S.away = true;
mini.away = true;
await waitFor(() => S.quiet && mini.quiet, 'both stand-in hosts have stopped asking');
await sleep(400);
db.prepare(`UPDATE hosts SET last_seen = datetime('now', '-10 minutes') WHERE host_id IN ('studio', 'mini')`).run();
await waitFor(async () => (await api('/api/addons')).body.can_add.length === 0, 'the board has no computer to add on');
await pressed(a, '#ao-add');
await until(a, `document.querySelectorAll('#ao-cannot > *').length === 2`, 'a line for each computer');
eq(await J(a, `[...document.querySelectorAll('#ao-cannot > *')].map((l) => l.textContent)`), ['Waiting for Mac mini', 'Waiting for Studio Mac'], 'with two computers away the panel has one line for each: "Waiting for Mac mini", "Waiting for Studio Mac"');
await both(a, 'add-two-computers-away', '#dlg');
mini.last = 0;
mini.away = false;
await until(a, `!document.querySelector('#ao-cannot') && document.querySelectorAll('#al-rows .al-row').length > 0`, 'the panel goes on by itself', 20000);
eq(await J(a, `[document.getElementById('dlg').open, !!document.querySelector('#ao-host'), [...document.querySelectorAll('#al-cannot > *')].map((c) => c.textContent), document.querySelectorAll('#al-rows [id^="al-get-"]').length, document.querySelector('#al-added-jira')?.textContent ?? null, !!document.querySelector('#al-folder')]`),
  [true, false, ['Mac mini needs an update.'], 0, 'Added', true], 'when one of them is back the panel goes on by itself, to the list. That one computer does not download: with no select it is said once, above the rows, "Mac mini needs an update."; no row has an Add, "Added" stays, and so does "From a folder…"');
await both(a, 'list-one-computer-cannot-download', '#dlg');
await fromFolder(a);
await until(a, `document.querySelectorAll('#ao-dirs .dir-row').length > 0`, '"From a folder…" lists that computer\'s folders', 15000);
eq(await J(a, `[!!document.querySelector('#ao-host'), [...document.querySelectorAll('#ao-crumbs .crumb')].map((c) => c.textContent)]`), [false, ['dana']], 'and "From a folder…" still goes to that computer\'s folders');
await cancelOut(a);
await until(a, `!document.getElementById('dlg').open`, 'Cancel closes it');
S.last = 0;
S.away = false;
await waitFor(async () => (await api('/api/addons')).body.can_add.length === 2 && (await rowOf('jira')).state.code === 'ok', 'both computers are back', 20000);
await closeSettings(a);

/* ---------- the public list ---------- */

console.log('\nthe public list: its own states, in the rows\' place');
await a.front();
await openSettings(a);
await until(a, `!!document.querySelector('#ao-jira')`, 'the row is drawn');
if (await has(a, '#ao-body-jira')) await pressed(a, '#ao-press-jira');
// "That folder has changed" is a folder's line: whether the dialog ever says it from here on is kept, and read after the downloads below.
await a.evalJs(`(() => { window.__folderSaid = false; const d = document.getElementById('dlg'); new MutationObserver(() => { if (/That folder has changed/.test(d.textContent)) window.__folderSaid = true; }).observe(d, { subtree: true, childList: true, characterData: true }); return 'ok'; })()`);
/** Is this element's ink the page's var(<name>)? */
const inVar = (page, sel, name) => page.evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const p = document.createElement('span'); p.style.color = 'var(${name})'; e.parentElement.append(p); const want = getComputedStyle(p).color; p.remove(); return getComputedStyle(e).color === want; })()`);
const hostOn = (page, id) => page.evalJs(`(() => { const s = document.querySelector('#ao-host'); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok'; })()`);
/** What every row of the list has at its right, by id, in the order drawn. */
const rights = (page) => J(page, `Object.fromEntries([...document.querySelectorAll('#al-rows .al-row')].map((r) => { const x = r.querySelector('.al-r'); const b = x.querySelector('button'); return [r.id.slice(7), x.textContent.trim() + (b && b.disabled ? ' (held)' : '')]; }))`);
const stateIs = (page, state, what, timeout = 15000) => until(page, `document.querySelector('#al-state')?.dataset.state === ${JSON.stringify(state)}`, what, timeout);
const search = (page, q) => page.evalJs(`(() => { const i = document.querySelector('#al-q'); i.focus(); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; })()`);
const askLines = (page) => J(page, `[...document.querySelectorAll('#ao-ask-does li')].map((l) => l.textContent)`);
const askFoot = (page) => J(page, `[...document.querySelectorAll('#ao-ask .dlg-foot button')].map((b) => [b.textContent, b.disabled])`);
const posts = (page) => asked(page, '/^POST .*api\\/addons\\//');
/** The list on the board's page, with Host on the computer that downloads. */
const openList = async (n = 9) => {
  await pressed(a, '#ao-add');
  await rowsAre(a, n);
  await hostOn(a, 'studio');
  await until(a, `document.querySelector('#ao-host').value === 'studio' && !document.querySelector('#al-cannot')`, 'Host is the computer that downloads');
};
const THIS = CONTAINER ? 'Runs a program on this computer' : 'Runs a program on Studio Mac';
const FLOORS_NONE = [['All floors', false], ['data-pipeline', false], ['docs-site', false], ['mobile-app', false], ['site-rebuild', false]];

// A short list: nothing scrolls, and the line over the rows still ends at the field's edge.
LS.index = listIndex(['linear', 'notes', 'pager']);
await relist();
await pressed(a, '#ao-add');
await rowsAre(a, 3, 'a list of three');
eq(await J(a, `(() => { const r = document.querySelector('#al-rows'); const x = document.querySelector('#al-box').getBoundingClientRect(); const h = document.querySelector('#ao-host').getBoundingClientRect(); const row = document.querySelector('.al-row').getBoundingClientRect(); return [r.scrollHeight <= r.clientHeight, Math.round(x.left - h.left), Math.round(x.right - h.right), Math.round(x.right - row.right)]; })()`), [true, 0, 0, 0],
  'with three in it the list does not scroll, and the line over the rows is as wide as the field above and the rows below (designer, 19484)');
await both(a, 'list-three', '#dlg');
await pressed(a, '#ao-add-cancel');
await until(a, `!document.getElementById('dlg').open`, 'Cancel closes the list');
LS.index = listIndex([]);
await relist();
LS.mode = 503;
let hits = LS.hits.length;
let lists = await asked(a, LIST_RX);
await pressed(a, '#ao-add');
await stateIs(a, 'unreachable', 'the list cannot be reached');
eq([await listState(a), LS.hits.length - hits, await asked(a, LIST_RX) - lists], [['unreachable', "Can't reach the list.", 'Try again', false], 1, 1],
  'the list does not answer (a 503): "Can\'t reach the list." with Try again, in the rows\' place; the open asked for it once');
eq(await J(a, `[!!document.querySelector('#ao-host'), !!document.querySelector('#al-q'), !!document.querySelector('#al-cannot'), [...document.querySelectorAll('#ao-add-panel .dlg-foot button')].map((b) => b.textContent)]`), [true, false, false, ['From a folder…', 'Cancel']],
  'Host (two computers) and the foot are there whatever the list\'s state; with no row to add, nothing is said of a computer');
ok(await inText(a, '#al-state > span'), 'in the text\'s own ink');
await both(a, 'list-unreachable', '#dlg');
LS.mode = 'bad';
await pressed(a, '#al-again');
await stateIs(a, 'invalid', 'the list cannot be read');
eq([await listState(a), LS.hits.length - hits, await asked(a, LIST_RX) - lists], [['invalid', "Can't read the list.", 'Try again', false], 2, 2],
  'Try again asks for it again; what answers is not a list: "Can\'t read the list." with Try again');
await both(a, 'list-invalid', '#dlg');
LS.mode = 'ok';
LS.delay = 4000;
await watchList(a);
await pressed(a, '#al-again');
await until(a, `!!document.querySelector('#al-state[data-state="reading"] .pspin')`, 'the list is being read');
eq(await listState(a), ['reading', '', null, true], 'being read: the quiet spinner and no words, in the dialog too');
await both(a, 'list-reading', '#dlg');
await stateIs(a, 'empty', 'the list is empty');
LS.delay = 0;
const reread = await J(a, 'window.__al');
ok(reread.spin - reread.reading >= 380, `on Try again too the spinner comes only after 400 ms (${Math.round(reread.spin - reread.reading)} ms after the read began)`, JSON.stringify(reread));
eq(await listState(a), ['empty', 'The list is empty.', null, false], 'a list with nothing in it: "The list is empty.", and no Try again');
await both(a, 'list-empty', '#dlg');
await a.key('Escape');
await until(a, `!document.getElementById('dlg').open && !document.querySelector('#ao-add').disabled`, 'Escape closes the list');
eq(await J(a, `[document.getElementById('settings-dlg').open, document.querySelector('#ao-add').disabled]`), [true, false], 'Escape closes the list and leaves Settings, with the + there to press again');

console.log('\nthe public list: nine entries and two computers');
LS.index = listIndex(NINE);
await relist();
hits = LS.hits.length;
lists = await asked(a, LIST_RX);
await pressed(a, '#ao-add');
await rowsAre(a, 9);
eq(await J(a, `(() => { const top = (s) => Math.round(document.querySelector(s).getBoundingClientRect().top); const q = document.querySelector('#al-q');
  return [document.querySelector('#ao-add-panel .field > span').textContent, [...document.querySelectorAll('#ao-host option')].map((o) => o.textContent), document.querySelector('#ao-host').value, q.placeholder, q.classList.contains('input'), document.activeElement === q,
    top('#ao-host') < top('#al-q') && top('#al-q') < top('#al-cannot') && top('#al-cannot') < top('#al-rows') && top('#al-rows') < top('#ao-add-panel .dlg-foot'), [...document.querySelectorAll('#al-rows .al-nm')].map((n) => n.textContent)]; })()`),
  ['Host', ['Mac mini', 'Studio Mac'], 'mini', 'search…', true, true, true, namesOf(NINE)],
  'two computers and nine entries, from top to bottom: Host (Take a desk\'s select, nothing chosen beyond the first), the search field (an .input, "search…", focused), what is said of the computer, the rows by name, the foot');
eq([LS.hits.length - hits, await asked(a, LIST_RX) - lists], [1, 1], 'and that open asked the board once, which read the list once (its copy had been let go)');

console.log('\na computer that cannot download');
eq([await J(a, `[...document.querySelectorAll('#al-cannot > *')].map((c) => c.textContent)`), await inText(a, '#al-cannot > span'), await J(a, `document.querySelectorAll('#al-rows [id^="al-get-"]').length`), await rightOf(a, 'calendar'), await underOf(a, 'calendar'), await rightOf(a, 'jira'), await rightOf(a, 'future'), await underOf(a, 'future'), await has(a, '#al-folder')],
  [['Mac mini needs an update.'], true, 0, ['', null], [], ['Added', 'words'], ['', null], [['Needs Orchestratinator 9.1', 'Check for updates']], true],
  'Host names a computer that does not download: "Mac mini needs an update." once, above the rows and under Host and search, in the text\'s ink, with no Check for updates (that check would not update it). The rows stay; one that could be added has nothing at its right and no line; "Added" and "Needs Orchestratinator 9.1" stay, and so does "From a folder…"');
await both(a, 'list-cannot-download', '#dlg');
// It begins to download while the list is up.
mini.listed.linear = download(LISTED.linear);
mini.lists = true;
mini.last = 0;
await until(a, `!document.querySelector('#al-cannot') && !!document.querySelector('#al-get-linear')`, 'the computer can download now', 25000);
eq([await a.evalJs(`document.querySelector('#ao-host').value`), (await rights(a)).linear], ['mini', 'Add'], 'when that computer can download, the line goes and Add appears with no press');
let reads = S.ops('read').length;
await pressed(a, '#al-get-linear');
await until(a, `!!document.querySelector('#ao-ask')`, 'the ask for a download on the other computer');
eq([(await askLines(a))[0], mini.ops('read').at(-1)?.list?.id, S.ops('read').length - reads, (await sentBy(a)).at(-1)], ['Runs a program on Mac mini', 'linear', 0, ['read', { host_id: 'mini', list: 'linear' }]],
  'Add goes to the computer Host names, and the ask names the computer that downloaded it: "Runs a program on Mac mini"');
await pressed(a, '#ao-add-cancel');
await rowsAre(a, 9, 'Cancel in the ask goes back to the list');
mini.lists = false;
mini.last = 0;
await hostOn(a, 'studio');
await until(a, `!document.querySelector('#al-cannot') && !!document.querySelector('#al-get-calendar')`, 'Host names the computer that downloads');
lists = await asked(a, LIST_RX);
ok(true, 'Host names one that can: no line, and Add is there');
S.lists = false;
S.last = 0;
await until(a, `document.querySelector('#al-cannot > span')?.textContent === 'Studio Mac needs an update.'`, 'that computer stops downloading', 25000);
eq([await J(a, `[...document.querySelectorAll('#al-cannot > *')].map((c) => [c.tagName, c.textContent, c.dataset.ao ?? null])`), await J(a, `document.querySelectorAll('#al-rows [id^="al-get-"]').length`), await rightOf(a, 'jira')],
  [CONTAINER ? [['SPAN', 'Studio Mac needs an update.', null], ['BUTTON', 'Check for updates', 'update']] : [['SPAN', 'Studio Mac needs an update.', null]], 0, ['Added', 'words']],
  'a computer that stops downloading while the list is up is said by itself, and its rows lose their buttons; Check for updates stands beside the line where this board\'s own update is that computer\'s (the row\'s own test)');
await both(a, 'list-cannot-download-check-for-updates', '#dlg');
S.lists = true;
S.last = 0;
await until(a, `!document.querySelector('#al-cannot') && !!document.querySelector('#al-get-calendar')`, 'the computer downloads again', 25000);
eq(await asked(a, LIST_RX) - lists, 0, 'and none of that read the list again: which computer can download comes with GET /api/addons');

console.log('\nthe rows and their scroll bar');
{
  // Half way down, so a row is cut at each end; then the same with a scroll bar that takes up space, as on Windows.
  await a.evalJs(`(() => { const r = document.querySelector('#al-rows'); r.scrollTop = Math.round((r.scrollHeight - r.clientHeight) / 2); return 'ok'; })()`);
  await both(a, 'list-nine-scrolled', '#dlg');
  const under = () => J(a, `(() => { const r = document.querySelector('#al-rows'); const b = r.getBoundingClientRect(); const inner = b.left + r.clientLeft + r.clientWidth; const q = document.querySelector('#al-q').getBoundingClientRect(); const d = document.getElementById('dlg');
    return [r.scrollHeight > r.clientHeight, [...r.querySelectorAll('.al-r > *, .al-main')].every((x) => x.getBoundingClientRect().right <= inner + 0.5), Math.round(b.right - q.right), (() => { const x = document.querySelector('#al-box'); const xb = x.getBoundingClientRect(); return [getComputedStyle(x).borderTopWidth, Math.round(xb.left - q.left), Math.round(xb.right - q.right)]; })(), d.scrollWidth <= d.clientWidth]; })()`);
  eq(await under(), [true, true, 16, ['1px', 0, 0], true], 'the rows scroll, their scroll bar stands 16 px out in the dialog\'s padding with no button under it, and the line across the top, which says where they are cut, runs from the search field\'s left edge to its right');
  await a.evalJs(`(() => { const s = document.createElement('style'); s.id = 'wide-bar'; s.textContent = '#al-rows::-webkit-scrollbar { width: 17px } #al-rows::-webkit-scrollbar-thumb { background: #888 }'; document.head.append(s); return 'ok'; })()`);
  await sleep(200);
  eq([await J(a, `(() => { const r = document.querySelector('#al-rows'); return r.offsetWidth - r.clientWidth; })()`), await under()], [17, [true, true, 16, ['1px', 0, 0], true]], 'with a scroll bar 17 px wide that takes up space: nothing is under it either, and the dialog does not scroll sideways');
  await both(a, 'list-nine-wide-scroll-bar', '#dlg');
  await a.evalJs(`document.getElementById('wide-bar').remove(); document.querySelector('#al-rows').scrollTop = 0; 'ok'`);
  eq([await inText(a, '#al-sum-linear'), await J(a, `(() => { const q = document.querySelector('#al-q'); const m = document.createElement('span'); m.style.color = 'var(--needs-muted)'; document.body.append(m); const want = getComputedStyle(m).color; m.remove(); return [getComputedStyle(q, '::placeholder').color === want, q.getAttribute('aria-label')]; })()`)], [true, [true, 'Search add-ons']],
    'a row\'s summary is in the text\'s ink; the search\'s placeholder is the ink "Optional" has, and the field has a name for a screen reader');
}

console.log('\na row of the list');
eq(await rights(a), { calendar: 'Add', changelog: 'Add', future: '', jira: 'Added', linear: 'Add', notes: 'Add', pager: 'Add', timer: 'Add', weather: 'Add' },
  'at the right of each row: Add for one that can be added, "Added" for one added from a folder (though the list has a newer one), nothing for one that needs a newer Orchestratinator');
eq([await underOf(a, 'future'), await inVar(a, '#al-needs-future > span', '--muted'), await inVar(a, '#al-added-jira', '--muted'), await J(a, `(() => { const b = document.querySelector('#al-upd-future'); return [b.tagName, b.className, b.dataset.ao]; })()`)],
  [[['Needs Orchestratinator 9.1', 'Check for updates']], true, true, ['BUTTON', 'al-link', 'update']],
  'under the summary of the one that needs a newer Orchestratinator: "Needs Orchestratinator 9.1", muted, and Check for updates as a link (the page has that check); "Added" is muted');
eq(await J(a, `(() => { const by = document.querySelector('#al-by-linear'); const nm = document.querySelector('#al-nm-linear'); const sum = document.querySelector('#al-sum-linear'); const lh = parseFloat(getComputedStyle(sum).lineHeight);
  const ic = document.querySelector('#al-row-calendar .ao-ic').getBoundingClientRect(); const det = document.querySelector('#al-det-linear');
  return [[...new Set([...document.querySelectorAll('#al-rows .al-r')].map((r) => Math.round(r.getBoundingClientRect().width)))], [Math.round(ic.width), Math.round(ic.height)], !!document.querySelector('#al-row-calendar .ao-ic img[src^="data:image/svg+xml"]'),
    [nm.textContent, nm.scrollWidth <= nm.clientWidth], [by.textContent, by.scrollWidth > by.clientWidth, getComputedStyle(by).textOverflow], [det.textContent, det.getBoundingClientRect().right <= document.querySelector('#al-row-linear .al-main').getBoundingClientRect().right + 0.5],
    Math.round(sum.getBoundingClientRect().height / lh), Math.round(document.querySelector('#al-sum-calendar').getBoundingClientRect().height / lh),
    /\\d+\\.\\d+\\.\\d+|linear\\.app|example\\.org|atlassian/.test(document.querySelector('#al-rows').textContent)]; })()`),
  [[92], [40, 40], true, ['Linear issues and cycles', true], ['by The Linear Add-on Working Group at Acme.', true, 'ellipsis'], ['Details', true], 2, 1, false],
  'a row: the icon at 40 (an <img>), the name whole, the author cut with "…" where the row is too narrow for both, Details still in the row, the summary on two lines at most, a right column 92 px wide whatever is in it, and no version or site anywhere');
eq(await J(a, `[...document.querySelectorAll('#al-rows .al-det')].map((d) => [d.tagName, d.target, d.getAttribute('href')])`), NINE.map((id) => ['A', '_blank', `${LIST_PAGE}/${id}`]), 'each row\'s Details is a link to that add-on\'s own page in the public repository');

console.log('\nthe search');
await a.press('#al-q');
await a.type('dana');
await rowsAre(a, 3, 'the search narrows the rows');
eq([await listRows(a), await a.evalJs(`document.querySelector('#al-q').value`), await a.evalJs(`document.activeElement?.id`)], [['calendar', 'jira', 'pager'], 'dana', 'al-q'], 'typed into the search: the rows whose author matches, with the field still focused and holding what was typed');
await search(a, 'STANDUP');
await rowsAre(a, 1);
const byName = await listRows(a);
await search(a, 'forecast');
await until(a, `document.querySelector('#al-rows .al-row')?.id === 'al-row-weather'`, 'a summary matches');
eq([byName, await listRows(a)], [['timer'], ['weather']], 'it matches what a row shows, in any case: a name ("STANDUP"), a summary ("forecast")');
await search(a, 'no such thing');
await stateIs(a, 'nomatch', 'nothing matches');
eq([await listState(a), await a.evalJs(`document.querySelector('#al-q').value`), await a.evalJs(`document.activeElement?.id`), await has(a, '#ao-host'), await has(a, '#al-folder')], [['nomatch', 'Nothing matches.', null, false], 'no such thing', 'al-q', true, true],
  'no match: "Nothing matches." in the rows\' place, the search still there to change');
await both(a, 'list-no-match', '#dlg');
await search(a, '');
await rowsAre(a, 9, 'the search emptied: every row');
eq(await asked(a, LIST_RX) - lists, 0, 'and searching asks the board nothing');

console.log('\nAdd: "Downloading…", then the ask');
// Where the row, its summary, its right column and the row after it stand, from the row's own corner (the rows scroll).
const placed = () => J(a, `(() => { const o = document.querySelector('#al-row-notes').getBoundingClientRect(); return ['#al-row-notes', '#al-sum-notes', '#al-r-notes', '#al-row-pager'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.left - o.left), Math.round(r.top - o.top), Math.round(r.width), Math.round(r.height)]; }); })()`);
await a.evalJs(`document.querySelector('#al-row-notes').scrollIntoView({ block: 'center' })`);
const placedBefore = await placed();
S.delay.read = 4000;
reads = S.ops('read').length;
await pressed(a, '#al-get-notes');
await until(a, `!!document.querySelector('#al-down-notes')`, 'the row is downloading');
eq([await rightOf(a, 'notes'), await inVar(a, '#al-down-notes', '--muted'), (await rights(a)).calendar, (await rights(a)).pager, await J(a, `[document.querySelector('#ao-host').disabled, document.querySelector('#al-folder').disabled, document.querySelector('#ao-add-cancel').disabled]`), JSON.stringify(await placed()) === JSON.stringify(placedBefore)],
  [['Downloading…', 'words'], true, 'Add (held)', 'Add (held)', [true, true, false], true], 'Add becomes "Downloading…", muted; the other rows\' buttons are held, and so are Host and "From a folder…", while Cancel is not; nothing in the row or under it has moved');
await both(a, 'list-downloading', '#dlg');
await until(a, `!!document.querySelector('#ao-ask')`, 'the download is read and the ask is drawn', 15000);
S.delay.read = 0;
eq([S.ops('read').length - reads, S.ops('read').at(-1).list, 'path' in S.ops('read').at(-1), (await sentBy(a)).at(-1)], [1, { id: 'notes', version: '1.0.0', size: 4096, sha256: 'a'.repeat(64) }, false, ['read', { host_id: 'studio', list: 'notes' }]],
  'the page sent POST /api/addons/read { host_id, list: <id> }, and the computer was handed that add-on\'s id, version, size and sum from the board\'s own copy of the list, and no folder');
eq([await J(a, `[document.querySelector('#ao-ask-name').textContent, document.querySelector('#ao-ask-by').textContent, document.querySelector('#ao-ask-sum').textContent]`), await askLines(a), await J(a, `[...document.querySelectorAll('#ao-ask-fl label')].map((l) => [l.textContent.trim(), l.querySelector('input').checked])`), await askFoot(a)],
  [['Notes', 'by APPideas · 1.0.0', 'Keep notes beside your floors.'], [THIS, 'Adds tools for your agents', 'Says it connects to example.org'], FLOORS_NONE, [['Cancel', false], ['Choose a floor', true]]],
  'then the ask, as for a folder: its name, author and version, what it does (on the computer that downloaded it), the floors with none ticked');
await both(a, 'ask-from-the-list', '#dlg');
lists = await asked(a, LIST_RX);
await pressed(a, '#ao-add-cancel');
await rowsAre(a, 9, 'Cancel in the ask goes back to the list');
eq([await a.evalJs(`document.getElementById('dlg').open`), await a.evalJs(`document.querySelector('#ao-host').value`), (await rights(a)).notes, await asked(a, LIST_RX) - lists, await rowOf('notes')], [true, 'studio', 'Add', 0, null],
  'Cancel in the ask goes back to the list as it was (Host too), with nothing added and the list not read again');
// Cancel while a row is downloading.
S.delay.read = 2500;
reads = S.ops('read').length;
let posted = await posts(a);
await pressed(a, '#al-get-notes');
await until(a, `!!document.querySelector('#al-down-notes')`, 'the row is downloading again');
await pressed(a, '#ao-add-cancel');
await until(a, `!document.querySelector('#al-down-notes')`, 'Cancel stops waiting for the download');
eq([await a.evalJs(`document.getElementById('dlg').open`), await rights(a)], [true, { calendar: 'Add', changelog: 'Add', future: '', jira: 'Added', linear: 'Add', notes: 'Add', pager: 'Add', timer: 'Add', weather: 'Add' }], 'Cancel during "Downloading…" abandons the wait: the list stands, and every button is there again');
await waitFor(() => S.ops('read').length === reads + 1, 'the computer was asked for that download');
await sleep(3300);
S.delay.read = 0;
eq([await has(a, '#ao-ask'), await posts(a) - posted, await rowOf('notes')], [false, 1, null], 'when the computer answers afterwards no ask opens, and nothing was sent for the cancel: the one request is the read that was abandoned');
// And for real.
await pressed(a, '#al-get-notes');
await until(a, `!!document.querySelector('#ao-ask')`, 'the ask again');
await pressed(a, '#ao-ask-fl input[data-floor="site-rebuild"]');
await pressed(a, '#ao-add-yes');
await until(a, `!document.getElementById('dlg').open && !!document.querySelector('#ao-notes.open')`, 'Add closes the ask and the new row is there, open');
let notes = await rowOf('notes');
eq([notes.version, notes.host_id, notes.floors, S.ops('add').at(-1).list, S.ops('add').at(-1).expect_id, (await sentBy(a)).at(-1)], ['1.0.0', 'studio', ['site-rebuild'], { id: 'notes', version: '1.0.0', size: 4096, sha256: 'a'.repeat(64) }, 'notes', ['add', { host_id: 'studio', list: 'notes', floors: ['site-rebuild'] }]],
  'Add in the ask sends POST /api/addons/add { host_id, list: <id>, floors }, and it is added on that computer from its download');
const NOTES_KEY = 'tok-notes-55ee66ff00-NEVER-ON-THE-PAGE';
const setNotes = await api('/api/addons/set', { id: 'notes', settings: { folder: 'work', key: NOTES_KEY } });
if (setNotes.status !== 200) throw new Error(`could not set the notes add-on's settings: ${JSON.stringify(setNotes.body)}`);
await waitFor(async () => (await rowOf('notes')).settings.find((s) => s.key === 'key')?.set === true, 'its key is kept on its computer');

console.log('\na download that goes wrong: one line under the row\'s summary');
await openList();
const noteUnder = (id) => J(a, `(() => { const n = document.querySelector('#al-note-${id}'); if (!n) return null; const s = document.querySelector('#al-sum-${id}').getBoundingClientRect(); const r = n.getBoundingClientRect(); const row = document.querySelector('#al-row-${id}').getBoundingClientRect(); return [[...n.children].map((c) => c.textContent), r.top >= s.bottom && r.bottom <= row.bottom + 0.5 && Math.round(r.left) === Math.round(s.left)]; })()`);
lists = await asked(a, LIST_RX);
S.listed.calendar = () => ({ ok: false, error: 'list_unreachable', detail: 'The list answered 404.' });
await pressed(a, '#al-get-calendar');
await until(a, `!!document.querySelector('#al-note-calendar')`, 'the failed download is said');
eq([await noteUnder('calendar'), await inText(a, '#al-note-calendar'), (await rights(a)).calendar, (await listRows(a)).length, await asked(a, LIST_RX) - lists], [[["Studio Mac couldn't download it. Try again."], true], true, 'Add', 9, 0],
  'the computer could not download it: "Studio Mac couldn\'t download it. Try again." under that row\'s summary, in the text\'s ink, with Add there to press again');
await both(a, 'list-failed-download', '#dlg');
S.listed.calendar = () => ({ ok: false, error: 'list_mismatch' });
S.delay.read = 1500;
hits = LS.hits.length;
await pressed(a, '#al-get-calendar');
await until(a, `!!document.querySelector('#al-down-calendar')`, 'the row is downloading');
ok(!(await has(a, '#al-note-calendar')), 'and that line is gone at the next press');
S.delay.read = 0;
await until(a, `document.querySelector('#al-note-calendar span')?.textContent === "The download doesn't match the list, so it wasn't added."`, 'a download that does not match is said');
await waitFor(async () => (await asked(a, LIST_RX)) - lists === 1, 'the list is read again');
await rowsAre(a, 9);
eq([await noteUnder('calendar'), await asked(a, LIST_RX) - lists, LS.hits.length - hits, await rowOf('calendar')], [[["The download doesn't match the list, so it wasn't added."], true], 1, 2, null],
  'size or checksum differ: "The download doesn\'t match the list, so it wasn\'t added.", and the list is read again, by the page once (the stand-in was asked twice: for the press, the board having let its copy go at the failure before, and for that read), so the next press meets the list as it is now');
await both(a, 'list-failed-mismatch', '#dlg');
// It leaves the list while its row is on screen.
LS.index = listIndex(NINE.filter((id) => id !== 'calendar'));
await relist();
S.listed.calendar = download(LISTED.calendar);
await pressed(a, '#al-get-calendar');
await until(a, `!!document.querySelector('#al-gone')`, 'an add-on that left the list is said');
await rowsAre(a, 8, 'the list is read again, without it');
eq([await J(a, `(() => { const g = document.querySelector('#al-gone'); return [g.textContent.trim(), g.getBoundingClientRect().bottom <= document.querySelector('#al-rows').getBoundingClientRect().top, g.nextElementSibling.id]; })()`), await inText(a, '#al-gone'), await listRows(a), await has(a, '#al-q'), await has(a, '#al-note-calendar')],
  [['Calendar is no longer in the list.', true, 'al-box'], true, NINE.filter((id) => id !== 'calendar'), false, false],
  'it left the list since it was shown: the list is read again, and above it "Calendar is no longer in the list."; eight entries are left, so the search goes');
await both(a, 'list-gone', '#dlg');
LS.index = listIndex(NINE);
// The folder's own causes, word for word: the first through the computer, the rest as the board would answer (given by the check).
S.listed.linear = () => ({ ok: false, error: 'addon_invalid', detail: 'version is not three numbers, as in 1.2.3.' });
await pressed(a, '#al-get-linear');
await until(a, `!!document.querySelector('#al-note-linear')`, 'a download that cannot be read is said');
eq([(await noteUnder('linear'))?.[0], await has(a, '#al-gone')], [["That add-on can't be read: version is not three numbers, as in 1.2.3."], false], 'it cannot be read: "That add-on can\'t be read: <the fault>." under its row; what was said above the list went at that press');
S.listed.linear = download(LISTED.linear);
const LIST_GIVEN = [
  [409, refusedAs('addon_name_taken', { name: 'Linear issues and cycles' }), ['An add-on called Linear issues and cycles is already added.']],
  [409, refusedAs('addon_needs_board', { name: 'Linear issues and cycles', needs: '9.1.0' }), ['Linear issues and cycles needs Orchestratinator 9.1 or later.', 'Check for updates']],
  [409, refusedAs('host_old', { computer: 'Studio Mac' }), ['Studio Mac needs an update.']],
  [409, refusedAs('no_host', { computer: 'Studio Mac' }), ["Studio Mac isn't connected."]],
  [409, refusedAs('addon_host_cannot', { computer: 'Studio Mac' }), ["Studio Mac can't run add-ons."]],
  [504, refusedAs('addon_host_silent'), ["Studio Mac didn't answer. Try again."]],
  [500, {}, ["That didn't work. Try again."]],
];
const listSaid = [];
for (const [status, body, want] of LIST_GIVEN) {
  await answerNext(a, '/api\\/addons\\/read/', status, body);
  await pressed(a, '#al-get-linear');
  await until(a, `document.querySelector('#al-note-linear span')?.textContent === ${JSON.stringify(want[0])}`, `the line ${JSON.stringify(want[0])}`);
  listSaid.push((await noteUnder('linear'))[0]);
}
eq(listSaid, LIST_GIVEN.map(([, , want]) => want), 'and each other cause has the folder\'s own line, under the row (the answers given by the check): a name that is taken, a newer Orchestratinator needed (with Check for updates), a computer too old, not connected, one that runs no add-ons, one that does not answer, anything else');
await both(a, 'list-failed-other', '#dlg');
// The board itself cannot read the list at the press: the list's own state.
await relist();
LS.mode = 503;
await pressed(a, '#al-get-linear');
await stateIs(a, 'unreachable', 'the board cannot reach the list at Add');
eq(await listState(a), ['unreachable', "Can't reach the list.", 'Try again', false], 'Add when the board cannot reach the list (409 list_unreachable, no computer named): the list\'s own "Can\'t reach the list." with Try again');
LS.mode = 'ok';
await pressed(a, '#al-again');
await rowsAre(a, 9, 'Try again reads the list');
await relist();
LS.mode = 'bad';
await pressed(a, '#al-get-linear');
await stateIs(a, 'invalid', 'the board cannot read the list at Add');
eq(await listState(a), ['invalid', "Can't read the list.", 'Try again', false], 'and when what it reads is not a list (409 list_invalid): "Can\'t read the list." with Try again');
LS.mode = 'ok';
await pressed(a, '#al-again');
await rowsAre(a, 9, 'Try again reads the list');

console.log('\nthe download is gone at Add: fetched again by itself');
S.listed.pager = download(LISTED.pager);
await pressed(a, '#al-get-pager');
await until(a, `!!document.querySelector('#ao-ask')`, 'the ask for Pager');
await pressed(a, '#ao-ask-fl input[data-floor="site-rebuild"]');
S.lost = 1;
S.delay.read = 4000;
reads = S.ops('read').length;
let adds = S.ops('add').length;
await pressed(a, '#ao-add-yes');
await until(a, `document.querySelector('#ao-add-yes')?.textContent === 'Downloading…'`, 'the ask downloads it again');
eq(await askFoot(a), [['Cancel', false], ['Downloading…', true]], 'the computer no longer holds the download (addon_changed): the ask\'s button reads "Downloading…" again, held, and Cancel is there');
await both(a, 'ask-downloading-again', '#dlg');
await until(a, `!document.getElementById('dlg').open && !!document.querySelector('#ao-pager.open')`, 'it is added', 20000);
S.delay.read = 0;
eq([S.ops('read').length - reads, S.ops('add').length - adds, (await sentBy(a)).slice(-3).map(([to, body]) => [to, body.list]), (await rowOf('pager'))?.floors], [1, 2, [['add', 'pager'], ['read', 'pager'], ['add', 'pager']], ['site-rebuild']],
  'the page read it again by itself, once; the same version with every line as it was shown is added with no second yes, on the floor that was ticked');
// What comes the second time says more than the person agreed to.
await openList();
S.listed.weather = download(LISTED.weather);
await pressed(a, '#al-get-weather');
await until(a, `!!document.querySelector('#ao-ask')`, 'the ask for Weather');
await pressed(a, '#ao-ask-fl input[data-floor="docs-site"]');
await pressed(a, '#ao-ask-fl input[data-floor="mobile-app"]');
S.listed.weather = download({ ...LISTED.weather, sites: ['example.org', 'example.net'], ...WINDOW });
S.lost = 1;
await pressed(a, '#ao-add-yes');
await until(a, `!!document.querySelector('#ao-ask .al-new') && document.querySelector('#ao-add-yes')?.textContent === 'Add'`, 'the ask is drawn again', 20000);
eq([await askLines(a), await J(a, `[...document.querySelectorAll('#ao-ask-does li')].map((l) => !!l.querySelector('.al-new'))`), await J(a, `[...document.querySelectorAll('#ao-ask-does .al-fresh')].map((b) => [b.textContent, getComputedStyle(b).fontWeight])`), await inVar(a, '#ao-ask .al-new', '--accent'),
  await J(a, `[...document.querySelectorAll('#ao-ask-fl label')].map((l) => [l.textContent.trim(), l.querySelector('input').checked])`), await askFoot(a), await rowOf('weather')],
  [[THIS, 'Adds tools for your agents', 'Says it connects to example.org, example.net New', 'Adds a window New'], [false, false, true, true], [['example.net', '600']], true,
    [['All floors', false], ['data-pipeline', false], ['docs-site', true], ['mobile-app', true], ['site-rebuild', false]], [['Cancel', false], ['Add', false]], null],
  'downloaded again and not what was shown: the ask is drawn again with "New", in the accent colour, on each line that was not there before and the new site last, in semibold; the ticked floors stay ticked, and it waits for Add with nothing added');
await both(a, 'ask-again-new', '#dlg');
await pressed(a, '#ao-add-yes');
await until(a, `!document.getElementById('dlg').open && !!document.querySelector('#ao-weather.open')`, 'Add, pressed for what is now shown, adds it', 20000);
eq((await rowOf('weather')).floors.slice().sort(), ['docs-site', 'mobile-app'], 'and that Add adds it, on the floors that stayed ticked');
// Lost a second time; then a second download that fails.
await openList();
S.listed.changelog = download(LISTED.changelog);
await pressed(a, '#al-get-changelog');
await until(a, `!!document.querySelector('#ao-ask')`, 'the ask for Changelog');
await pressed(a, '#ao-ask-fl input[data-floor="site-rebuild"]');
S.lost = 2;
reads = S.ops('read').length;
await pressed(a, '#ao-add-yes');
await until(a, `document.querySelector('#ao-ask-note')?.textContent === "That didn't work. Try again."`, 'lost a second time is said', 20000);
eq([await J(a, `(() => { const n = document.querySelector('#ao-ask-note').getBoundingClientRect(); return [n.bottom <= document.querySelector('#ao-ask .dlg-foot').getBoundingClientRect().top, n.top >= document.querySelector('#ao-ask-floors').getBoundingClientRect().bottom]; })()`), await inText(a, '#ao-ask-note'), await askFoot(a), S.ops('read').length - reads, await a.evalJs(`document.querySelector('#ao-ask-fl input[data-floor="site-rebuild"]').checked`), await rowOf('changelog')],
  [[true, true], true, [['Cancel', false], ['Add', false]], 1, true, null],
  'lost a second time: "That didn\'t work. Try again." above the ask\'s buttons, in the text\'s ink, and Add is there again; the page fetched it again once for that press, and nothing is added');
await both(a, 'ask-again-lost-twice', '#dlg');
S.lost = 1;
S.listed.changelog = () => ({ ok: false, error: 'list_unreachable', detail: 'The list answered 404.' });
await pressed(a, '#ao-add-yes');
await until(a, `document.querySelector('#ao-ask-note')?.textContent === "Studio Mac couldn't download it. Try again."`, 'the second download failing is said', 20000);
eq([await askFoot(a), await rowOf('changelog')], [[['Cancel', false], ['Add', false]], null], 'the second download fails: the list\'s own line for that cause, "Studio Mac couldn\'t download it. Try again.", above the ask\'s buttons, and Add is there again');
await both(a, 'ask-again-download-failed', '#dlg');
S.listed.changelog = download(LISTED.changelog);
await pressed(a, '#ao-add-yes');
await until(a, `!document.getElementById('dlg').open && !!document.querySelector('#ao-changelog.open')`, 'pressed again, it is fetched and added', 20000);
ok((await rowOf('changelog'))?.floors?.[0] === 'site-rebuild', 'and Add pressed again fetches it and adds it');
// Cancel while the ask is downloading.
await openList();
S.listed.timer = download(LISTED.timer);
await pressed(a, '#al-get-timer');
await until(a, `!!document.querySelector('#ao-ask')`, 'the ask for the timer');
S.lost = 1;
S.delay.read = 2500;
adds = S.ops('add').length;
posted = await posts(a);
await pressed(a, '#ao-add-yes');
await until(a, `document.querySelector('#ao-add-yes')?.textContent === 'Downloading…'`, 'the ask downloads it again');
await pressed(a, '#ao-add-cancel');
await until(a, `!!document.querySelector('#ao-add-panel.al') && !document.querySelector('#ao-ask')`, 'Cancel leaves the ask');
await sleep(3300);
S.delay.read = 0;
eq([await a.evalJs(`document.getElementById('dlg').open`), await has(a, '#ao-ask'), await rowOf('timer'), S.ops('add').length - adds, await posts(a) - posted], [true, false, null, 1, 2],
  'Cancel works during the ask\'s "Downloading…" as it does on the row: back to the list, and when the download comes nothing is added and nothing more is sent (the add that was refused and the read that was abandoned are the two requests)');
eq(await a.evalJs(`window.__folderSaid`), false, '"That folder has changed" was never said of a download');
await pressed(a, '#ao-add-cancel');
await until(a, `!document.getElementById('dlg').open`, 'Cancel in the list closes it');

console.log('\nan update: "Update available", and nothing asked of the list for it');
const NOTES_11 = { ...LISTED.notes, version: '1.1.0', sites: ['example.org', 'example.net'], ...WINDOW };
LS.index = listIndex(NINE, { notes: NOTES_11 });
S.listed.notes = download(NOTES_11);
await relist();
if (await has(a, '#ao-body-changelog')) await pressed(a, '#ao-press-changelog');
await lineIs(a, 'notes', 'site-rebuild on Studio Mac', 15000);
lists = await asked(a, LIST_RX);
hits = LS.hits.length;
const lineSince = Date.now();
eq([(await rowOf('notes')).update ?? null, await has(a, '#ao-update-notes')], [null, false], 'the list has a newer Notes, and nobody has opened the list since the board let its copy go: the row says nothing of it, and the page does not ask');
// The list is opened somewhere else: on the app's tab.
await tab.front();
await tab.goto(`${base}/?settings=1&section=addons`);
await until(tab, `document.querySelectorAll('#ao-list > .ao').length === 5`, 'the tab lists the five', 15000);
await pressed(tab, '#ao-add');
await rowsAre(tab, 9, 'the list on the tab');
await a.front();
await lineIs(a, 'notes', 'Update available', 25000);
eq([await tone(a, 'notes'), await inVar(a, '#ao-ln-notes', '--muted'), (await rowOf('notes')).update, await has(a, '#ao-body-notes'), LS.hits.length - hits], ['', true, '1.1.0', false, 1],
  'once the list has been read (opened in another window), the row\'s line is "Update available", muted, in the floors\' place, from `update` on its row in GET /api/addons; the row has not opened for it');
await a.evalJs(`document.querySelector('#ao-notes').scrollIntoView({ block: 'center' })`);
await both(a, 'update-available-closed', '#ao-notes');
await pressed(a, '#ao-press-notes');
await until(a, `!!document.querySelector('#ao-update-notes')`, 'the open row offers the update');
eq([await acts(a, 'notes'), (await bodyParts(a, 'notes'))[0]], [['Update to 1.1.0'], 'ao-act'], 'in the open row, first: "Update to 1.1.0"');
await a.evalJs(`document.querySelector('#ao-notes').scrollIntoView({ block: 'center' })`);
await both(a, 'update-available-open', '#ao-notes');
await S.says('notes', { code: 'not_answering' });
await lineIs(a, 'notes', "Isn't answering");
eq([await acts(a, 'notes'), await tone(a, 'notes')], [['Try again', 'Update to 1.1.0'], 'bad'], 'a fault\'s line comes first, and "Update to 1.1.0" stands after the state\'s own action, since the update may be the cure');
await S.says('notes', null);
await lineIs(a, 'notes', 'Update available', 15000);
await pressed(a, '#ao-sw-notes');
await until(a, `document.querySelector('#ao-notes').dataset.state === 'off'`, 'switched off');
eq(await line(a, 'notes'), '', 'Off still says nothing');
await pressed(a, '#ao-sw-notes');
await lineIs(a, 'notes', 'Update available', 25000);
await sleep(Math.max(0, 11000 - (Date.now() - lineSince)));
eq(await asked(a, LIST_RX) - lists, 0, `and in all of that (${Math.round((Date.now() - lineSince) / 1000)} s, with the row drawn, opened, at fault, off and on) this page never asked for the list: a row is not a reason to read it`);

console.log('\n"Update to": the ask, with Update and "New"');
// A download that fails is said beside the button.
S.listed.notes = () => ({ ok: false, error: 'list_unreachable', detail: 'The list answered 404.' });
await pressed(a, '#ao-update-notes');
await until(a, `document.querySelector('#ao-update-said-notes')?.textContent === "Studio Mac couldn't download it. Try again."`, 'the failed download is said beside the button');
await waitFor(async () => (await rowOf('notes')).update === undefined, 'the board has let its copy of the list go');
await a.evalJs(`document.getElementById('refresh-now').click()`);
await sleep(1200);
eq([await acts(a, 'notes'), await inText(a, '#ao-update-said-notes'), await a.evalJs(`document.querySelector('#ao-update-notes').disabled`), (await sentBy(a)).at(-1)], [['Update to 1.1.0', "Studio Mac couldn't download it. Try again."], true, false, ['read', { host_id: 'studio', list: 'notes' }]],
  'a download that fails from the row: one line beside the button, in the list\'s words and the text\'s ink; the button stays to press again, though the board no longer names an update (it let its copy of the list go)');
eq(await line(a, 'notes'), 'Update available', 'and the row\'s line is still "Update available": there still is one (designer, 19479)');
await a.evalJs(`document.querySelector('#ao-notes').scrollIntoView({ block: 'center' })`);
await both(a, 'update-failed', '#ao-notes');
S.listed.notes = download(NOTES_11);
S.delay.read = 4000;
reads = S.ops('read').length;
await pressed(a, '#ao-update-notes');
await until(a, `document.querySelector('#ao-update-notes')?.textContent === 'Downloading…'`, 'the button reads Downloading…');
eq([await J(a, `(() => { const b = document.querySelector('#ao-update-notes'); return [b.textContent, b.disabled]; })()`), await has(a, '#ao-update-said-notes')], [['Downloading…', true], false], 'pressed, it reads "Downloading…", and what was said beside it is gone');
eq(await line(a, 'notes'), 'Update available', 'while it downloads the row\'s line is "Update available" too');
await a.evalJs(`document.querySelector('#ao-notes').scrollIntoView({ block: 'center' })`);
await both(a, 'update-downloading', '#ao-notes');
await until(a, `document.getElementById('dlg').open && !!document.querySelector('#ao-ask')`, 'the update\'s ask opens', 15000);
S.delay.read = 0;
eq([await J(a, `[document.querySelector('#ao-ask-name').textContent, document.querySelector('#ao-ask-by').textContent]`), await askLines(a), await J(a, `[...document.querySelectorAll('#ao-ask-does li')].map((l) => !!l.querySelector('.al-new'))`), await J(a, `[...document.querySelectorAll('#ao-ask-does .al-fresh')].map((b) => [b.textContent, getComputedStyle(b).fontWeight])`), await inVar(a, '#ao-ask .al-new', '--accent'), await has(a, '#ao-ask-floors'), await askFoot(a), S.ops('read').length - reads],
  [['Notes', 'by APPideas · 1.1.0'], [THIS, 'Adds tools for your agents', 'Says it connects to example.org, example.net New', 'Adds a window New'], [false, false, true, true], [['example.net', '600']], true, false, [['Cancel', false], ['Update', false]], 1],
  'then the ask opens, with Update in place of Add: "New", in the accent colour, on each line the added one did not have (replaces.says), the new site last in semibold, and no floors (it keeps the ones it has)');
await both(a, 'ask-update-new', '#dlg');
await pressed(a, '#ao-add-cancel');
await until(a, `!document.getElementById('dlg').open`, 'Cancel closes an update\'s ask');
eq([(await rowOf('notes')).version, await a.evalJs(`document.getElementById('settings-dlg').open`)], ['1.0.0', true], 'Cancel there closes it (there is no list behind it), with nothing changed');

console.log('\nits files gone, and it came from the list: "Add again…" downloads it');
await S.says('notes', { code: 'missing' });
await lineIs(a, 'notes', 'Its files are missing');
eq([await acts(a, 'notes'), (await rowOf('notes')).update, (await rowOf('notes')).listed], [['Add again…'], '1.1.0', true], 'the one button is "Add again…", though the list has a newer version: it brings the list\'s, so "Update to" is not drawn beside it');
S.listed.notes = () => ({ ok: false, error: 'list_unreachable', detail: 'The list answered 404.' });
S.delay.read = 1500;
await pressed(a, '#ao-again-notes');
await until(a, `document.querySelector('#ao-again-notes')?.textContent === 'Downloading…'`, '"Add again…" reads Downloading…');
eq([await J(a, `[document.querySelector('#ao-again-notes').disabled, document.getElementById('dlg').open]`), (await sentBy(a)).at(-1)], [[true, false], ['read', { host_id: 'studio', list: 'notes' }]], 'pressed, it reads "Downloading…", held; no folder picker opens, and its computer is asked for the list\'s download');
await until(a, `document.querySelector('#ao-update-said-notes')?.textContent === "Studio Mac couldn't download it. Try again."`, 'the failed Add again is said beside the button', 15000);
S.delay.read = 0;
eq([await acts(a, 'notes'), await inText(a, '#ao-update-said-notes'), await line(a, 'notes')], [['Add again…', "Studio Mac couldn't download it. Try again."], true, 'Its files are missing'], 'a failure is the list\'s own line, beside the button, which is there to press again; the row\'s line stays "Its files are missing"');
await a.evalJs(`document.querySelector('#ao-notes').scrollIntoView({ block: 'center' })`);
await both(a, 'again-from-list-failed', '#ao-notes');
S.listed.notes = download(NOTES_11);
await pressed(a, '#ao-again-notes');
await until(a, `document.getElementById('dlg').open && !!document.querySelector('#ao-ask')`, 'Add again\'s ask opens', 15000);
eq([await askFoot(a), await has(a, '#ao-ask-floors'), await J(a, `document.querySelectorAll('#ao-ask .al-new').length`)], [[['Cancel', false], ['Update', false]], false, 2], 'the list has a newer version by now: the ask is the update\'s, with Update and "New" on what it did not have before, and no floors');
await pressed(a, '#ao-add-cancel');
await until(a, `!document.getElementById('dlg').open`, 'Cancel closes it');
await S.says('notes', null);
await lineIs(a, 'notes', 'Update available', 25000);

console.log('\nthe list and an update on the app\'s tab');
await tab.front();
await tab.goto(`${base}/?settings=1&section=addons`);
await until(tab, `document.querySelectorAll('#ao-list > .ao').length === 5 && document.querySelector('#ao-ln-notes')?.textContent === 'Update available'`, 'the tab lists the five, one with an update', 20000);
await sleep(600);
eq([await J(tab, `[...document.querySelectorAll('#ao-list .ao.open')].map((r) => r.id)`), await asked(tab, LIST_RX)], [[], 0], '"Update available" is not a fault: on the app\'s tab no row opens by itself for it, and the tab has not asked for the list');
await both(tab, 'tab-update-available-closed', '#set-page');
await pressed(tab, '#ao-press-notes');
await until(tab, `!!document.querySelector('#ao-update-notes')`, 'the open row on the tab');
await both(tab, 'tab-update-available-open', '#set-page');
await pressed(tab, '#ao-press-notes');
await pressed(tab, '#ao-add');
await rowsAre(tab, 9, 'the list on the tab');
await hostOn(tab, 'studio');
await until(tab, `!document.querySelector('#al-cannot') && !!document.querySelector('#al-get-calendar')`, 'Host on the tab is the computer that downloads');
eq([await rights(tab), await J(tab, `(() => { const r = document.querySelector('#al-rows'); const cs = getComputedStyle(r); return [!!document.querySelector('#ao-add-panel h3'), cs.overflowY, r.scrollHeight <= r.clientHeight + 1, document.getElementById('dlg').open, !!document.querySelector('#ao-host'), document.activeElement?.id]; })()`)],
  [{ calendar: 'Add', changelog: 'Added', future: '', jira: 'Added', linear: 'Add', notes: 'Update', pager: 'Added', timer: 'Add', weather: 'Added' }, [false, 'visible', true, false, true, 'al-q']],
  'on the app\'s tab, one of each row: Add, "Added" (from the list or a folder), Update for the one added from the list that the list has a newer one of, and nothing at the right of the one that needs a newer Orchestratinator; in the page\'s flow with no inner scroll, Host and the search (focused) above');
await both(tab, 'tab-list-nine', '#set-page');
// Check for updates under a row, in the app: asked of the app, as the row in Settings asks.
await tab.evalJs(`window.__realOpen = window.open; window.__appAsked = []; window.open = (...x) => { window.__appAsked.push(x); return null; }; 'ok'`);
await pressed(tab, '#al-upd-future');
eq(await J(tab, 'window.__appAsked'), [['/?settings=general&check=1', '_blank']], 'in the app, Check for updates under a row asks the app for its own check (settings=general&check=1) and nothing else');
await tab.evalJs(`window.open = window.__realOpen; 'ok'`);
await search(tab, 'no such thing');
await stateIs(tab, 'nomatch', 'nothing matches on the tab');
await both(tab, 'tab-list-no-match', '#set-page');
await search(tab, '');
await rowsAre(tab, 9);
await hostOn(tab, 'mini');
await until(tab, `document.querySelector('#al-cannot > span')?.textContent === 'Mac mini needs an update.'`, 'the tab says the computer needs an update', 25000);
eq([await J(tab, `[...document.querySelectorAll('#al-cannot > *')].map((c) => c.textContent)`), await rights(tab)], [['Mac mini needs an update.'], { calendar: '', changelog: 'Added', future: '', jira: 'Added', linear: '', notes: 'Update', pager: 'Added', timer: '', weather: 'Added' }],
  'Host names the computer that does not download: no Add on any row, and Update still there for the one that is on a computer that does, since an update follows the computer the add-on is on');
await both(tab, 'tab-list-cannot-download', '#set-page');
// Update from the list's row, with Host on the other computer.
reads = S.ops('read').length;
const miniReads = mini.ops('read').length;
S.delay.read = 4000;
await pressed(tab, '#al-get-notes');
await until(tab, `!!document.querySelector('#al-down-notes')`, 'the row is downloading on the tab');
await both(tab, 'tab-list-downloading', '#set-page');
await until(tab, `!!document.querySelector('#set-ao-body #ao-ask')`, 'the update\'s ask in the page', 15000);
S.delay.read = 0;
eq([(await sentBy(tab)).at(-1), S.ops('read').length - reads, mini.ops('read').length - miniReads, (await askLines(tab))[0], await askFoot(tab), await J(tab, `[...document.querySelectorAll('#ao-ask-does li')].map((l) => !!l.querySelector('.al-new'))`)],
  [['read', { host_id: 'studio', list: 'notes' }], 1, 0, THIS, [['Cancel', false], ['Update', false]], [false, false, true, true]],
  'Update on the list\'s row goes to the computer the add-on is on, whatever Host says, and the ask is the update\'s: Update, with "New"');
await both(tab, 'tab-ask-update-new', '#set-page');
await pressed(tab, '#ao-add-yes');
await until(tab, `!document.querySelector('#ao-ask') && !!document.querySelector('#ao-notes.open')`, 'Update is taken', 20000);
notes = await rowOf('notes');
eq([notes.version, notes.floors, notes.settings.find((s) => s.key === 'folder')?.value, notes.settings.find((s) => s.key === 'key')?.set, notes.update ?? null, (await sentBy(tab)).at(-1), S.ops('add').at(-1).list?.version],
  ['1.1.0', ['site-rebuild'], 'work', true, null, ['add', { host_id: 'studio', list: 'notes', id: 'notes' }], '1.1.0'],
  'Update sends POST /api/addons/add with `id` beside `list`; the row is the new version with its floors, its setting and its saved key kept, and no update left to offer');
eq([await holds(a, NOTES_KEY), await holds(tab, NOTES_KEY)], [CLEAN, CLEAN], 'and its saved key is nowhere on either page');
// A download that fails, on the tab; then the list's states (the board's answers given by the check).
await pressed(tab, '#ao-add');
await rowsAre(tab, 9, 'the list on the tab again');
await hostOn(tab, 'studio');
await until(tab, `!!document.querySelector('#al-get-calendar')`, 'Host on the tab is the computer that downloads');
S.listed.calendar = () => ({ ok: false, error: 'list_unreachable', detail: 'The list answered 404.' });
await pressed(tab, '#al-get-calendar');
await until(tab, `document.querySelector('#al-note-calendar span')?.textContent === "Studio Mac couldn't download it. Try again."`, 'the failed download is said on the tab');
await both(tab, 'tab-list-failed-download', '#set-page');
S.listed.calendar = download(LISTED.calendar);
await pressed(tab, '#ao-add-cancel');
await until(tab, `!document.querySelector('#ao-add-panel')`, 'Cancel closes the list on the tab');
const tabStates = [];
for (const [given, state, name] of [[{ list: null, code: 'list_unreachable' }, 'unreachable', 'tab-list-unreachable'], [{ list: null, code: 'list_invalid' }, 'invalid', 'tab-list-invalid'], [{ list: [], read_at: new Date().toISOString() }, 'empty', 'tab-list-empty']]) {
  await answerNext(tab, LIST_RX, 200, given);
  await pressed(tab, tabStates.length ? '#al-again' : '#ao-add');
  await stateIs(tab, state, `the tab draws the list's ${state} state`);
  tabStates.push(await listState(tab));
  await both(tab, name, '#set-page');
}
eq(tabStates, [['unreachable', "Can't reach the list.", 'Try again', false], ['invalid', "Can't read the list.", 'Try again', false], ['empty', 'The list is empty.', null, false]], 'on the tab the list\'s states are the same words in the section\'s place (the board\'s answers given by the check)');
await pressed(tab, '#ao-add-cancel');
await until(tab, `!document.querySelector('#ao-add-panel')`, 'Cancel closes the list on the tab');

console.log('\nan update with nothing new is added at once, and a newer one this board cannot run');
await a.front();
const NOTES_111 = { ...NOTES_11, version: '1.1.1' };
LS.index = listIndex(NINE, { notes: NOTES_111 });
S.listed.notes = download(NOTES_111);
// A window of its view, open across the update: the frame in it is marked.
const nw = await hooked({ base: `${base}/addon?id=notes` });
const shownIn = `(() => { const f = document.querySelector('#vw-frame'); return !!f && !f.classList.contains('under'); })()`;
await until(nw, shownIn, 'the view of Notes 1.1.0 is shown in its window', 20000);
await nw.evalJs(`document.querySelector('#vw-frame').dataset.was = '1.1.0'; 'ok'`);
const nwReads = await asked(nw, '/api\\/addons$/');
await a.front();
await nw.front();
await until(nw, `window.__asked.filter((x) => /api\\/addons$/.test(x)).length > ${nwReads}`, 'come back to, the window reads its row again');
await sleep(600);
eq(await J(nw, `[document.querySelectorAll('iframe').length, document.querySelector('#vw-frame')?.dataset.was ?? null]`), [1, '1.1.0'], 'a view\'s window that reads its row again at the same version keeps its frame: the view is not started again by a read');
await a.front();
const seeUpdate = async (to) => {
  await relist();
  await api('/api/addons/list');
  await a.evalJs(`document.getElementById('refresh-now').click()`);
  await lineIs(a, 'notes', 'Update available', 25000);
  if (!(await has(a, '#ao-body-notes'))) await pressed(a, '#ao-press-notes');
  await until(a, `document.querySelector('#ao-update-notes')?.textContent === 'Update to ${to}'`, `the open row offers ${to}`);
};
// A press on its row in Settings fails first, and the update is then made from the list.
await seeUpdate('1.1.1');
S.listed.notes = () => ({ ok: false, error: 'list_unreachable', detail: 'The list answered 404.' });
await pressed(a, '#ao-update-notes');
await until(a, `!!document.querySelector('#ao-update-said-notes')`, 'the failed download is said on the row');
S.listed.notes = download(NOTES_111);
await openList();
eq((await rights(a)).notes, 'Update', 'the list has a newer one of an add-on added from it: Update at its row\'s right');
await both(a, 'list-nine', '#dlg');
// Whether an ask was ever drawn: kept from the press on, so one drawn and put away is seen.
const watchAsk = (page) => page.evalJs(`window.__sawAsk = false; window.__askWatch?.disconnect(); window.__askWatch = new MutationObserver(() => { if (document.querySelector('#ao-ask')) window.__sawAsk = true; }); window.__askWatch.observe(document.body, { childList: true, subtree: true }); 'ok'`);
const sawAsk = (page) => page.evalJs('window.__sawAsk');
await watchAsk(a);
S.delay.add = 1500;
posted = await posts(a);
await pressed(a, '#al-get-notes');
await waitFor(async () => S.ops('add').at(-1)?.list?.version === '1.1.1', 'the update is being added');
eq((await rights(a)).notes, 'Downloading…', 'the row reads "Downloading…" until it is added, not only until it is read');
await until(a, `document.querySelector('#al-added-notes')?.textContent === 'Added'`, 'the row reads Added', 20000);
S.delay.add = 0;
eq([await sawAsk(a), await a.evalJs(`document.getElementById('dlg').open`), (await rowOf('notes')).version, await posts(a) - posted, (await sentBy(a)).slice(-2), (await rights(a)).weather],
  [false, true, '1.1.1', 2, [['read', { host_id: 'studio', list: 'notes' }], ['add', { host_id: 'studio', list: 'notes', id: 'notes' }]], 'Added'],
  'an update that asks for nothing more is updated by the press: no ask is ever drawn, the list stays with the row reading "Added", and the two requests are the read and the add');
await both(a, 'list-updated', '#dlg');
await pressed(a, '#ao-add-cancel');
await until(a, `!document.getElementById('dlg').open`, 'Cancel closes the list');
await lineIs(a, 'notes', 'site-rebuild on Studio Mac');
eq([await has(a, '#ao-update-notes'), await has(a, '#ao-update-said-notes')], [false, false], 'and its row in Settings has let go of what the failed press there had said: no button, no line beside it');
await until(nw, `(() => { const f = document.querySelector('#vw-frame'); return !!f && f.dataset.was !== '1.1.0'; })()`, 'the window open across the update has a new frame', 20000);
await nw.front();
await until(nw, shownIn, 'and the new view is shown', 20000);
eq(await J(nw, `[document.querySelectorAll('iframe').length, document.querySelector('#vw-frame').dataset.was ?? null, !!document.querySelector('#vw-cover')]`), [1, null, false],
  'updated while its window is open, the view is made again from what the board holds now: one frame, a new one, and no cover (the old view does not go on running over the new version\'s tools)');
await nw.close();
await a.front();
// From its row in Settings, with the download lost between the read and the add.
const NOTES_112 = { ...NOTES_111, version: '1.1.2' };
LS.index = listIndex(NINE, { notes: NOTES_112 });
S.listed.notes = download(NOTES_112);
await seeUpdate('1.1.2');
eq(await acts(a, 'notes'), ['Update to 1.1.2'], 'the next version is offered with nothing beside the button: what the earlier press said does not come back with it');
const before111 = await rowOf('notes');
await watchAsk(a);
S.lost = 1;
S.delay.add = 1200;
posted = await posts(a);
await pressed(a, '#ao-update-notes');
await waitFor(async () => S.ops('add').at(-1)?.list?.version === '1.1.2', 'the update is being added');
// Its first check has not come back when it is added: every line the row draws from then on is kept.
S.state.notes = { code: 'checking' };
await a.evalJs(`window.__lines = []; window.__lineWatch = new MutationObserver(() => { const r = document.querySelector('#ao-notes'); if (r?.querySelector('#ao-by-notes')?.textContent.startsWith('1.1.2')) window.__lines.push(r.querySelector('#ao-ln-notes').textContent); }); window.__lineWatch.observe(document.querySelector('#set-addons'), { childList: true, subtree: true, characterData: true, attributes: true }); 'ok'`);
eq([await acts(a, 'notes'), await line(a, 'notes')], [['Downloading…'], 'Update available'], 'pressed on its row in Settings, it reads "Downloading…" until it is added');
await until(a, `!document.querySelector('#ao-update-notes') && document.querySelector('#ao-notes').textContent.includes('1.1.2')`, 'the row is the new version', 25000);
S.delay.add = 0;
await lineIs(a, 'notes', 'Checking…', 6000);
eq(await J(a, `[...new Set(window.__lines)]`), ['site-rebuild on Studio Mac', 'Checking…'], 'updated, the row never says "Update available" again: its normal line for the first second of its check, then "Checking…"');
await a.evalJs(`window.__lineWatch.disconnect(); 'ok'`);
await S.says('notes', null);
await lineIs(a, 'notes', 'site-rebuild on Studio Mac', 15000);
const at112 = await rowOf('notes');
eq([await sawAsk(a), await a.evalJs(`document.getElementById('dlg').open`), (await sentBy(a)).slice(-4).map((x) => x[0]), await posts(a) - posted, at112.version, at112.floors, at112.settings.find((s2) => s2.key === 'folder')?.value, at112.settings.find((s2) => s2.key === 'key')?.set],
  [false, false, ['read', 'add', 'read', 'add'], 4, '1.1.2', before111.floors, 'work', true],
  'updated there and then with no ask, its floors, its setting and its saved key kept; a computer that had lost the download fetches it once more by itself');
eq([await has(a, '#ao-body-notes'), await line(a, 'notes'), await acts(a, 'notes'), await a.evalJs(`document.activeElement?.id`)], [true, 'site-rebuild on Studio Mac', [], 'ao-press-notes'],
  'the row stays open where it is, "Update available" gives way to its normal line, and the focus is on the row, since the button that was pressed is gone');
await a.evalJs(`document.querySelector('#ao-notes').scrollIntoView({ block: 'center' })`);
await both(a, 'updated-at-once', '#ao-notes');
// Fetched a second time, what came asks for more than the first did: then the ask is drawn after all.
const NOTES_113 = { ...NOTES_112, version: '1.1.3' };
const WIDER = { ...NOTES_113, sites: [...NOTES_112.sites, 'example.com'] };
LS.index = listIndex(NINE, { notes: NOTES_113 });
S.listed.notes = download(NOTES_113);
await seeUpdate('1.1.3');
S.lost = 1;
S.delay.add = 1200;
adds = S.ops('add').length;
await pressed(a, '#ao-update-notes');
await waitFor(async () => S.ops('add').length > adds, 'the first add is on its way');
S.listed.notes = download(WIDER);
await until(a, `document.getElementById('dlg').open && !!document.querySelector('#ao-ask')`, 'the ask opens', 20000);
S.delay.add = 0;
eq([await J(a, `[...document.querySelectorAll('#ao-ask-does .al-fresh')].map((b) => b.textContent)`), await askFoot(a), (await rowOf('notes')).version, S.ops('add').length - adds], [['example.com'], [['Cancel', false], ['Update', false]], '1.1.2', 1],
  'the second download names a site the added one did not have: nothing is added, and the ask opens with "New" on it');
await both(a, 'ask-update-site', '#dlg');
await pressed(a, '#ao-add-cancel');
await until(a, `!document.getElementById('dlg').open`, 'Cancel closes it');
// Taking something away, and a setting it now needs, are no reason to ask.
const LESS = { ...NOTES_113, sites: ['example.org'], user_config: { ...NOTES_113.user_config, team: { type: 'string', title: 'Team', required: true } } };
LS.index = listIndex(NINE, { notes: LESS });
S.listed.notes = download(LESS);
await seeUpdate('1.1.3');
await watchAsk(a);
await pressed(a, '#ao-update-notes');
await lineIs(a, 'notes', 'Needs its Team', 25000);
eq([await sawAsk(a), (await rowOf('notes')).version], [false, '1.1.3'], 'an update that names fewer sites and needs a new setting is added at once too, and its row says "Needs its Team"');
await both(a, 'updated-needs-setting', '#ao-notes');
// Its files gone at the version the list has: the same one is put back.
const keptNotes = await rowOf('notes');
await S.says('notes', { code: 'missing' });
if (!(await has(a, '#ao-body-notes'))) await pressed(a, '#ao-press-notes');
await until(a, `!!document.querySelector('#ao-again-notes')`, 'Add again… for the version the list has', 25000);
await pressed(a, '#ao-again-notes');
await until(a, `document.getElementById('dlg').open && !!document.querySelector('#ao-ask')`, 'its ask opens', 15000);
eq([await askFoot(a), await has(a, '#ao-ask-floors'), await J(a, `document.querySelectorAll('#ao-ask .al-new').length`)], [[['Cancel', false], ['Replace', false]], false, 0], 'the same version as it had: the ask has Replace, no "New" and no floors to choose');
S.state.notes = undefined;
await pressed(a, '#ao-add-yes');
await until(a, `!document.getElementById('dlg').open`, 'Replace is taken', 20000);
const putBack = await rowOf('notes');
eq([(await sentBy(a)).at(-1), putBack.version, putBack.floors, putBack.settings.find((s) => s.key === 'folder')?.value, putBack.settings.find((s) => s.key === 'key')?.set, putBack.on], [['add', { host_id: 'studio', list: 'notes' }], '1.1.3', keptNotes.floors, 'work', true, true], 'it is added from the list again, with its floors, its setting and its saved key kept');
await S.says('notes', null);
const NOTES_2 = { ...NOTES_111, version: '2.0.0', compatibility: { orchestratinator: '>=9.1.0' } };
LS.index = listIndex(NINE, { notes: NOTES_2 });
await relist();
await openList();
eq([await rightOf(a, 'notes'), await underOf(a, 'notes'), (await rowOf('notes')).update ?? null], [['Added', 'words'], [], null], 'an added one whose newer version needs a newer Orchestratinator reads "Added", with nothing under it, and its row in Settings is offered no update');
await pressed(a, '#ao-add-cancel');
await until(a, `!document.getElementById('dlg').open`, 'Cancel closes the list');

// As it was for the rows that follow: only Jira, and the list as the first rows had it.
for (const id of ['notes', 'pager', 'weather', 'changelog']) await api('/api/addons/remove', { id });
await until(a, `document.querySelectorAll('#ao-list > .ao').length === 1`, 'one row left', 15000);
LS.index = listIndex(EIGHT);
for (const id of NINE) S.listed[id] = download(LISTED[id]);
await relist();
await closeSettings(a);
await tab.front();
await tab.goto(`${base}/?settings=1&section=addons`);
await until(tab, `document.querySelectorAll('#ao-list > .ao').length === 1`, 'the tab has the one row', 15000);
await a.front();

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
S.pick = { mode: 'chosen', path: '/Users/dana/addons/trello', delay: 300 };
await pressed(a, '#ao-add');
await fromFolder(a);
await until(a, `!!document.querySelector('#ao-ask')`, 'the ask, on a board with no floors');
eq([await has(a, '#ao-ask-floors'), await J(a, `[...document.querySelectorAll('#ao-ask .dlg-foot button')].map((b) => [b.textContent, b.disabled])`)], [false, [['Cancel', false], ['Add', false]]], 'on a board with no floors the ask draws none, and Add is there');
await pressed(a, '#ao-add-yes');
await until(a, `!document.getElementById('dlg').open && !!document.querySelector('#ao-trello.open')`, 'added with no floor');
await lineIs(a, 'trello', '0 floors', 15000);
let onNone = await rowOf('trello');
eq([(await sentBy(a)).at(-1), onNone.floors, onNone.needs_floor ?? null, await tone(a, 'trello'), await has(a, '#ao-f-trello--floors')], [['add', { host_id: 'studio', path: '/Users/dana/addons/trello', floors: [] }], [], null, '', false],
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
  ['warn', ['Key', 'Secret', 'Floors', 'What it does', 'ao-ft'], [['All floors', false], ['first-floor', false]], false, []],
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
const viewOn = async (path, floors) => {
  const r = await api('/api/addons/read', { host_id: 'studio', path });
  if (r.status !== 200) throw new Error(`could not read ${path}: ${JSON.stringify(r.body)}`);
  const ad = await api('/api/addons/add', { host_id: 'studio', path, ...(floors === undefined ? {} : { floors }) });
  if (ad.status !== 200) throw new Error(`could not add ${path}: ${JSON.stringify(ad.body)}`);
};
await viewOn('/Users/dana/addons/floor-notes', []);
await viewOn('/Users/dana/addons/folder-viewer');
// A view for the whole board whose add-on also gives agents tools: on no
// floor the board asks a floor of it (the row's "Choose a floor"), and its
// window is still the whole board's, so it is not covered.
FOLDERS['/Users/dana/addons/board-tools'] = { manifest: { manifest_version: 1, id: 'board-tools', name: 'Board tools', version: '0.1.0', description: 'A board\'s window, and tools.', author: { name: 'APPideas' },
  server: { type: 'node', entry_point: 'connector.js', tools: ['list_cards'] }, view: { entry_point: 'view.html', scope: 'board' } }, view: QUIET_VIEW };
await viewOn('/Users/dana/addons/board-tools', []);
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
await until(nf, `!document.querySelector('#vw-cover') && !document.querySelector('#vw-frame').classList.contains('under')`, 'given a floor, the cover lifts by itself', 20000);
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

for (const h of hosts) h.running = false;
probe.server.close();
console.log(fails ? `\nFAIL · ${fails} of ${total} red` : `\nPASS · ${total} of ${total}`);
process.exit(fails ? 1 : 0);
