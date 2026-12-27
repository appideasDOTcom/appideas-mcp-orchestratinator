/*
 * The Add box ("What it does", the floors) of the add-ons named, in light and
 * dark, and what an update to the last of them says is new. Started by
 * add-box-shots.sh, which has the ports.
 *
 *   node --experimental-websocket add-box-shots.mjs <index.json> <pictures folder> <id> [<id> …]
 *
 * The page and the board are the real ones. The list is that file, answered
 * here. The computer is a stand-in, as in addons-shot.mjs: it downloads and
 * runs nothing. For the update, the last add-on is first added as a 0.0.1
 * made here, the same manifest without `reads`, `events`, `storage` and
 * `compatibility`; so every line those bring has to carry "New".
 *
 * It prints each box's lines and leaves the reading to a person. It fails
 * only when a box does not open.
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { open, endBrowser } from './drive.mjs';
import { boardProtocol } from './board-protocol.mjs';

const [file, OUT, ...IDS] = process.argv.slice(2);
const BASE = process.env.ORCH_SHOT_BASE;
const NOW = readFileSync(file, 'utf8');
const LAST = IDS.at(-1);
const find = (text, id) => JSON.parse(text).addons.find((a) => a.manifest.id === id);
for (const id of IDS) if (!find(NOW, id)) { console.error(`no ${id} in ${file}`); process.exit(2); }
const BEFORE = (() => {
  const j = JSON.parse(NOW);
  const e = j.addons.find((a) => a.manifest.id === LAST);
  e.archive = e.archive.replace(e.manifest.version, '0.0.1');
  e.manifest.version = '0.0.1';
  for (const k of ['reads', 'events', 'storage', 'compatibility']) delete e.manifest[k];
  return JSON.stringify(j);
})();
let index = NOW;
const H = { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (path, body, headers = H) => fetch(`${BASE}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });

const list = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(index); });
await new Promise((res, rej) => { list.once('error', rej); list.listen(Number(process.env.LIST_PORT), '127.0.0.1', res); });

/** A floor, made as an agent makes one: an MCP connect and a message. */
async function makeFloor(channel) {
  const h = (sid) => ({ ...H, accept: 'application/json, text/event-stream', 'x-channel': channel, 'x-agent': 'dev', ...(sid ? { 'mcp-session-id': sid } : {}) });
  const i = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'seed', version: '1' } } }, h());
  await i.text();
  await (await post('/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_message', arguments: { body: 'seed' } } }, h(i.headers.get('mcp-session-id')))).text();
}
for (const f of ['mobile-app', 'web-team']) await makeFloor(f);

/* The computer: it registers, takes work, and answers for add-ons. */
let running = true;
const answers = {
  add: (p) => { const a = find(index, p.id); return { manifest: a.manifest, icon: a.icon ?? null, view: a.manifest.view ? '<p>view</p>' : null, sizes: { connector: a.manifest.server ? 2000 : null, view: 11, icon: Buffer.byteLength(a.icon ?? '') }, same_source: false, dropped: [] }; },
  sync: (p) => ({ states: p.addons.map((a) => ({ id: a.id, state: { code: 'ok' } })) }),
};
const computer = (async () => {
  let done = [];
  for (let last = 0; running;) {
    if (Date.now() - last > 2000) {
      last = Date.now();
      const r = await post('/api/host/register', { host_id: 'mac', name: 'Studio Mac', protocol: await boardProtocol(BASE), boot: 'run-1', desks: [], roots: ['/Users/dana'], folders: [], turns: true, addons: 1 });
      if (!r.ok) throw new Error(`the computer was not let in: ${await r.text()}`);
    }
    const r = await fetch(`${BASE}/api/host/work?host_id=mac&boot=run-1&wait=1${done.length ? `&done=${done.join(',')}` : ''}`, { headers: H });
    const { work = [] } = await r.json();
    done = work.map((w) => w.id);
    for (const { kind, payload: p } of work) if (kind === 'addon') await (await post('/api/host/events', { host_id: 'mac', events: [{ type: 'addon', req: p.req, op: p.op, ok: true, ...(answers[p.op]?.(p) ?? {}) }] })).text();
  }
})();

const page = await open({ base: `${BASE}/?settings=1&section=addons` });
const seen = (sel) => page.waitFor(`!!document.querySelector(${JSON.stringify(sel)})`, { timeout: 15000 });
/** The list as it now is, on the board and on the page. */
const reread = async (text) => { index = text; await (await fetch(`${BASE}/api/addons/list?fresh=1`, { headers: H })).text(); await page.evalJs('location.reload()'); await sleep(2000); };
/** Presses `button`, waits for the box and prints its lines. */
const box = async (what, button, shot) => {
  await seen(`${button}:not([disabled])`);
  await page.press(button);
  await seen('#as-does li');
  await sleep(300);
  console.log(`\n${what}`);
  for (const l of JSON.parse(await page.evalJs(`JSON.stringify([...document.querySelectorAll('#as-does li')].map((l) => l.textContent))`))) console.log(`  ${l}`);
  if (shot) await page.shot(join(OUT, `${shot}.png`), '#as', { scale: 2, beyond: true, pad: 8 });
};
try {
  await page.resize(920, 900);
  for (const theme of ['light', 'dark']) {
    await page.scheme(theme);
    for (const id of IDS) { await box(`Add ${id}, ${theme}`, `#al-get-${id}`, `${id}-${theme}`); await page.press('#as-cancel'); await sleep(300); }
  }
  await page.scheme('light');
  await reread(BEFORE);
  await box(`Add ${LAST} 0.0.1`, `#al-get-${LAST}`);
  await page.evalJs(`[...document.querySelectorAll('#as [type=checkbox]')].at(-1).click()`);
  await sleep(200);
  await page.evalJs(`document.querySelector('#as-add').click()`);
  await seen(`#ao-${LAST}`);
  await reread(NOW);
  await box(`Update ${LAST} from 0.0.1`, `#ao-update-${LAST}`, `${LAST}-update`);
} catch (e) {
  console.log(await page.evalJs(`document.body.innerText.slice(0, 900)`));
  throw e;
} finally {
  running = false; await computer.catch(() => {});
  await page.close?.(); await endBrowser(); list.close();
}
process.exit(0);
