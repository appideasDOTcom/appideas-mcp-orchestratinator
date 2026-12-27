/*
 * docs/images/add-ons.png: Settings ▸ Add-ons with Jira added and signed in,
 * and the rest of the public list under it.
 *
 *   PORT=8906 DB_PATH="$(mktemp -d)/b.db" ORCH_AUTH_TOKEN=k ORCH_RELAY_SECRET= ORCH_ADDONS_LIST=http://127.0.0.1:8907/list node src/server.js &
 *   ORCH_CDP_PORT=9391 node --experimental-websocket .claude/skills/verify-ui-change/addons-shot.mjs <the add-ons repo>/index.json [out-dir]
 *
 * The page is the real one. The list is that file, answered here, so GitHub
 * is not asked. The computer is a stand-in (as in check-addons.mjs): it
 * downloads nothing, opens no page, and says the sign-in was accepted, so no
 * account is in it.
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { open, endBrowser } from './drive.mjs';
import { boardProtocol } from './board-protocol.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const BASE = process.env.ORCH_SHOT_BASE ?? 'http://localhost:8906';
const LIST_PORT = Number(process.env.LIST_PORT ?? 8907);
const INDEX = readFileSync(process.argv[2], 'utf8');
const OUT = process.argv[3] ?? join(REPO, 'docs', 'images');
const H = { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (path, body, headers = H) => fetch(`${BASE}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });

const list = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(INDEX); });
await new Promise((res, rej) => { list.once('error', rej); list.listen(LIST_PORT, '127.0.0.1', res); });

/** A floor, made as an agent makes one: an MCP connect and a message. */
async function makeFloor(channel) {
  const h = (sid) => ({ ...H, accept: 'application/json, text/event-stream', 'x-channel': channel, 'x-agent': 'dev', ...(sid ? { 'mcp-session-id': sid } : {}) });
  const i = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'seed', version: '1' } } }, h());
  await i.text();
  await (await post('/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_message', arguments: { body: 'seed' } } }, h(i.headers.get('mcp-session-id')))).text();
}
for (const f of ['mobile-app', 'web-team']) await makeFloor(f);

/* The computer: it registers, takes work, and answers for add-ons. */
const listed = Object.fromEntries(JSON.parse(INDEX).addons.map((a) => [a.manifest.id, a]));
let running = true; let signed = false;
const state = () => ({ code: signed ? 'ok' : 'signing_in', signed_in: signed });
const say = (e) => post('/api/host/events', { host_id: 'mac', events: [e] }).then((r) => r.text());
const answers = {
  add: (p) => ({ manifest: listed[p.id].manifest, icon: listed[p.id].icon ?? null, view: null, sizes: { connector: null, view: null, icon: Buffer.byteLength(listed[p.id].icon ?? '') }, same_source: false, dropped: [] }),
  sync: (p) => ({ states: p.addons.map((a) => ({ id: a.id, state: state() })) }),
  signin: () => ({ open: true }),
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
    for (const { kind, payload: p } of work) if (kind === 'addon') await say({ type: 'addon', req: p.req, op: p.op, ok: true, ...(answers[p.op]?.(p) ?? {}) });
  }
})();

const page = await open({ base: `${BASE}/?settings=1&section=addons` });
try {
  await page.resize(920, 900);
  await page.scheme('light');
  await page.waitFor(`!!document.querySelector('#al-row-jira .ac-ct button:not([disabled])')`, { timeout: 15000 });
  await page.press('#al-row-jira .ac-ct button');
  await page.waitFor(`!!document.querySelector('#as [type=checkbox]')`);
  await page.evalJs(`[...document.querySelectorAll('#as [type=checkbox]')].at(-1).click()`);
  await page.waitFor(`/^Add and sign in/.test(document.querySelector('#as-add').textContent)`);
  await page.evalJs(`document.querySelector('#as-add').click()`);
  await page.waitFor(`/Signing in/.test(document.querySelector('#ao-jira')?.textContent ?? '')`, { timeout: 15000 });
  signed = true;
  await say({ type: 'addon-state', id: 'jira', state: state() });
  await page.waitFor(`/web-team/.test(document.querySelector('#ao-jira')?.textContent ?? '')`, { timeout: 15000 });
  await page.evalJs(`document.activeElement?.blur()`);
  await sleep(400);
  await page.shot(join(OUT, 'add-ons.png'), '#set-page', { scale: 2, beyond: true, pad: 0 });
  console.log(`${join(OUT, 'add-ons.png')}: ${await page.evalJs(`document.querySelectorAll('.ac').length`)} cards`);
} catch (e) {
  console.log(await page.evalJs(`document.body.innerText.slice(0, 900)`));
  throw e;
} finally {
  running = false; await computer.catch(() => {});
  await page.close?.(); await endBrowser(); list.close();
}
process.exit(0);
