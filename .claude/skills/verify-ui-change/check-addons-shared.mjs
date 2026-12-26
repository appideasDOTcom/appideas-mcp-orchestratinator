/*
 * An add-on that keeps off the floors a guest can reach, on the page
 * (designer, SPEC 2e). Run by run-check-addons-shared.sh, whose first lines
 * say what it stands on. A floor becomes shared here the way it does for a
 * person: a guest's signed request reaches the board with a card that opens
 * the floor's building, and stops being so when the service ends the access.
 */
import http from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import { open } from './drive.mjs';
import { boardProtocol } from './board-protocol.mjs';

const base = process.argv[2];
const shots = process.argv[3];
const KEY = 'k';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; let total = 0;
const eq = (got, want, msg) => { total++; const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`  ${ok ? '✓' : '✗'} ${msg}${ok ? '' : `  (got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)})`}`); };
const stopped = (e) => { console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails + 1} of ${total + 1} red`); process.exit(1); };
process.on('uncaughtException', stopped); process.on('unhandledRejection', stopped);
const waitFor = async (fn, what, ms = 12000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`${what} — not in ${ms / 1000} s`); await sleep(60); } };

/* ---------- the board, by its own routes ---------- */

const api = async (path, body, headers = {}) => {
  const r = await fetch(`${base}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${path}: ${r.status} ${JSON.stringify(j)}`);
  return j;
};
const sign = (over = {}) => { const raw = Buffer.from(JSON.stringify({ v: 1, op: 'op_owner', name: 'Dana', role: 'owner', origin: 'http://b.localhost', iat: Date.now(), ...over })).toString('base64url'); return { 'x-orch-relay': raw, 'x-orch-relay-sig': createHmac('sha256', process.env.RELAY_SECRET).update(raw, 'utf8').digest('hex') }; };
const guestAt = (...buildings) => api('/api/floor', undefined, sign({ op: 'op_gail', name: 'Gail', role: 'guest', buildings }));
const guestGone = (buildings = []) => api('/api/relay/access', { op: 'op_gail', buildings }, sign());
const makeFloor = async (channel) => {
  const h = (sid) => ({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': channel, 'x-agent': 'dev', ...(sid ? { 'mcp-session-id': sid } : {}) });
  const i = await fetch(`${base}/mcp`, { method: 'POST', headers: h(), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'seed', version: '1' } } }) });
  const sid = i.headers.get('mcp-session-id'); await i.text();
  await (await fetch(`${base}/mcp`, { method: 'POST', headers: h(sid), body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_message', arguments: { body: 'seed' } } }) })).text();
};
const rowOf = async (id) => (await api('/api/addons')).addons.find((a) => a.id === id) ?? null;

/* ---------- the list, and a computer ---------- */

const VIEW = '<p>A window.</p><script>parent.postMessage({ orch: 1, type: "ready", api: 1 }, "*")</script>';
const man = (id, name, more) => ({ manifest_version: 1, id, name, version: '1.0.0', description: `${name}, for the check.`, author: { name: 'APPideas' }, ...more });
const TOOLS = { server: { type: 'node', entry_point: 'connector.js', tools: ['run'] }, sites: ['example.org'] };
const LISTED = [
  man('apart', 'Apart', { ...TOOLS, shared_floors: false }),
  man('plain', 'Plain', TOOLS),
  man('pane', 'Pane', { view: { entry_point: 'view.html', scope: 'floor' }, shared_floors: false }),
];
const index = { index: 1, addons: LISTED.map((m) => ({ manifest: m, icon: null, path: `add-ons/${m.id}`, archive: `${m.id}-${m.version}.tgz`, size: 4096, sha256: createHash('sha256').update(JSON.stringify(m)).digest('hex') })) };
const list = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify(index)); });
await new Promise((r) => list.listen(Number(process.env.LIST_PORT), '127.0.0.1', r));

const synced = {};
let running = true;
const H = { 'x-orchestratinator-key': KEY };
const addon = (p) => {
  if (p.op === 'add') { const m = LISTED.find((x) => x.id === p.id); return { ok: true, manifest: m, icon: null, view: m.view ? VIEW : null, sizes: { connector: m.server ? 15 : null, view: m.view ? VIEW.length : null, icon: null }, same_source: false, dropped: [] }; }
  if (p.op === 'sync') { for (const a of p.addons) synced[a.id] = a; return { ok: true, states: p.addons.map((a) => ({ id: a.id, state: { code: 'ok' } })) }; }
  return { ok: true, state: { code: 'ok' } };
};
const host = (async () => {
  let done = []; let last = 0;
  while (running) {
    try {
      if (Date.now() - last > 2000) { last = Date.now(); await api('/api/host/register', { host_id: 'studio', name: 'Studio Mac', protocol: await boardProtocol(base), boot: 'run-1', desks: [], roots: ['/Users/dana'], folders: [], turns: true, addons: 1 }, H); }
      const { work = [] } = await api(`/api/host/work?host_id=studio&boot=run-1&wait=1${done.length ? `&done=${done.join(',')}` : ''}`, undefined, H);
      done = work.map((w) => w.id);
      for (const w of work) if (w.kind === 'addon') await api('/api/host/events', { host_id: 'studio', events: [{ type: 'addon', req: w.payload.req, op: w.payload.op, ...addon(w.payload) }] }, H);
    } catch { await sleep(100); }
  }
})();
const toldOf = (id) => (synced[id] ? [synced[id].all_floors, [...synced[id].floors].sort()] : null);
const toldIs = async (id, want, msg) => { await waitFor(() => JSON.stringify(toldOf(id)) === JSON.stringify(want), 'x', 6000).catch(() => {}); eq(toldOf(id), want, msg); };

/* ---------- the page ---------- */

// A page nobody is touching reads its add-ons every 10 s (aoTick in app.js), so what a guest's coming or going changes is waited for a little longer than that.

for (const f of ['docs-site', 'mobile-app', 'site-rebuild']) await makeFloor(f);
await waitFor(async () => (await api('/api/addons')).can_add?.length, 'Studio Mac can take an add-on');
await api('/api/admin/building/create', { name: 'Client' });
const buildings = (await api('/api/buildings')).buildings;
const client = buildings.find((b) => b.name === 'Client').id;
const others = buildings.filter((b) => b.id !== client).map((b) => b.id);
await api('/api/admin/floor/building', { channel: 'mobile-app', building: client });

const page = await open({ base });
await page.goto(`${base}/?settings=1&section=addons`);
await page.resize(920, 900);
const J = (expr) => page.evalJs(`JSON.stringify(${expr})`).then((s) => (s === undefined ? undefined : JSON.parse(s)));
const until = (expr, what, timeout = 15000) => page.waitFor(expr, { timeout }).catch(async () => { await page.shot(`${shots}/STOPPED.png`).catch(() => {}); throw new Error(`${what} — not in ${timeout / 1000} s`); });
const press = async (sel) => { await until(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && !e.disabled && e.getClientRects().length > 0; })()`, `${sel} is there to press`); await page.evalJs(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`); await page.press(sel); };
const floors = (sel) => J(`[...document.querySelectorAll('${sel} label')].map((l) => [l.textContent.trim(), l.querySelector('input').checked, l.querySelector('input').disabled])`);
const floorsAre = async (sel, want, msg) => { const end = Date.now() + 14_000; let got; do { got = await floors(sel); if (JSON.stringify(got) === JSON.stringify(want)) break; await sleep(100); } while (Date.now() < end); eq(got, want, msg); };
const lineIs = async (id, want, msg) => { const end = Date.now() + 14_000; let got; do { got = await J(`document.querySelector('#ao-ln-${id}')?.textContent ?? null`); if (got === want) break; await sleep(100); } while (Date.now() < end); eq(got, want, msg); };
const button = () => J(`[...document.querySelectorAll('#as-ft button')].map((b) => [b.textContent, b.disabled]).at(-1)`);
const shot = async (name) => { if (process.env.NO_SHOTS) return; for (const s of ['light', 'dark']) { await page.scheme(s); await sleep(150); await page.shot(`${shots}/${name}-${s}.png`, '#set-page', { scale: 2, beyond: true, pad: 0 }); } await page.scheme('light'); };
const openCard = async (id) => { if (!(await J(`!!document.querySelector('#ao-body-${id}')?.getClientRects().length`))) await press(`#ao-${id} [data-ao="open"], #ao-${id} [aria-expanded]`); await until(`!!document.querySelector('#ao-body-${id}')?.getClientRects().length`, `${id}'s card is open`); };
await until(`!!document.querySelector('#al-get-apart')`, 'the list is drawn');

console.log('\nno guest: a list like any other');
await press('#al-get-apart');
await until(`!!document.querySelector('#as-f--floors')`, 'the setup is open');
eq(await floors('#as-f--floors'), [['All floors', false, false], ['docs-site', false, false], ['mobile-app', false, false], ['site-rebuild', false, false]], 'with nobody invited in, every floor can be ticked and no mark is said');
await press('#as-cancel');
await until(`!document.querySelector('#as')`, 'the setup is closed');

console.log('\na guest comes while the setup is open');
await press('#al-get-apart');
await until(`!!document.querySelector('#as-f--floors')`, 'the setup is open');
await press('#as-fl-1');
eq([(await floors('#as-f--floors'))[2], await button()], [['mobile-app', true, false], ['Add', false]], 'a floor is ticked, and Add is free');
await guestAt(client);
await floorsAre('#as-f--floors', [['All floors', false, false], ['docs-site', false, false], ['mobile-app · shared', false, true], ['site-rebuild', false, false]], 'the tick goes from the floor the guest can reach, in the open setup');
eq(await button(), ['Choose a floor', true], 'and the button is held again');
await press('#as-cancel');
await until(`!document.querySelector('#as')`, 'the setup is closed');

console.log('\na guest has reached one floor: the setup');
await page.goto(`${base}/?settings=1&section=addons`);
await press('#al-get-apart');
await until(`!!document.querySelector('#as-f--floors')`, 'the setup is open');
const ONE = [['All floors', false, false], ['docs-site', false, false], ['mobile-app · shared', false, true], ['site-rebuild', false, false]];
eq(await floors('#as-f--floors'), ONE, 'the shared floor keeps its place, says "· shared", and can\'t be ticked');
const mark = await J(`(() => { const l = [...document.querySelectorAll('#as-f--floors label')].find((x) => /shared/.test(x.textContent)); const p = document.createElement('span'); p.style.color = 'var(--needs-muted)'; l.parentElement.append(p); const want = getComputedStyle(p).color; p.remove(); const c = getComputedStyle(l); return [l.title, c.color === want, c.opacity]; })()`);
eq(mark, ['Apart stays off floors that have guests.', true, '1'], 'why is its title, in the add-on\'s own name; its ink is the muted one, at full strength');
await shot('setup-one-shared');
await press('#as-fl-all');
await floorsAre('#as-f--floors', [['All floors', true, false], ['docs-site', true, true], ['mobile-app · shared', false, true], ['site-rebuild', true, true]], '"All floors" ticks and holds the rest, and the shared one stays unticked');
await shot('setup-all');
await press('#as-add');
await until(`!!document.querySelector('#ao-apart')`, 'it is added', 20000);
await toldIs('apart', [false, ['docs-site', 'site-rebuild']], 'its computer is told the two floors that are not shared');
await lineIs('apart', '2 floors', 'and its card counts those: "2 floors", not "All floors"');
await openCard('apart');
await press('#ao-fl-apart-all');
await floorsAre('#ao-fl-apart', [['All floors', false, false], ['docs-site', true, false], ['mobile-app · shared', false, true], ['site-rebuild', true, false]], '"All floors" off leaves ticked the floors that were ticked on screen');
await waitFor(async () => (await rowOf('apart')).all_floors === false, 'the board has it');
eq((await rowOf('apart')).floors.slice().sort(), ['docs-site', 'site-rebuild'], 'and saves those alone');

console.log('\nthe guest leaves, a floor is chosen, and the guest comes back');
await guestGone();
await floorsAre('#ao-fl-apart', [['All floors', false, false], ['docs-site', true, false], ['mobile-app', false, false], ['site-rebuild', true, false]], 'with the guest\'s access ended the floor is free again, on the open card');
await press('#ao-fl-apart-1');
await waitFor(async () => (await rowOf('apart')).floors.includes('mobile-app'), 'the board has the third floor');
await guestAt(client);
await floorsAre('#ao-fl-apart', [['All floors', false, false], ['docs-site', true, false], ['mobile-app · shared', false, true], ['site-rebuild', true, false]], 'a guest again: the floor that was chosen is unticked and held');
await press('#ao-fl-apart-0');
await waitFor(async () => !(await rowOf('apart')).floors.includes('docs-site'), 'the board has the change');
eq((await rowOf('apart')).floors.slice().sort(), ['mobile-app', 'site-rebuild'], 'another floor unticked: the chosen one that is shared is kept');
await lineIs('apart', 'site-rebuild', 'its card names the one floor it is on now');
await shot('card-chosen-shared');
await press('#ao-fl-apart-2');
await lineIs('apart', 'Its floor is shared', 'on its shared floor alone: "Its floor is shared", not "Choose a floor"');
await shot('card-its-floor');
await toldIs('apart', [false, []], 'and its computer is told no floor');
await guestGone();
await lineIs('apart', 'mobile-app', 'the guest gone, it is back on its floor by itself');
await toldIs('apart', [false, ['mobile-app']], 'and its computer is told so');

console.log('\nbeside it, one that says nothing of guests');
await api('/api/addons/add', { host_id: 'studio', list: 'plain', sha256: index.addons[1].sha256, floors: ['mobile-app', 'docs-site'] });
await guestAt(client);
await until(`!!document.querySelector('#ao-plain')`, 'Plain is on the page');
await openCard('plain');
await floorsAre('#ao-fl-plain', [['All floors', false, false], ['docs-site', true, false], ['mobile-app', true, false], ['site-rebuild', false, false]], 'its list has no mark, guest or not');
await lineIs('plain', '2 floors', 'and it is on both of its floors');

console.log('\nevery floor shared');
await guestAt(client, ...others);
await waitFor(async () => (await rowOf('apart')).floors_shared?.length === 3, 'the board says all three are shared');
await api('/api/addons/set', { id: 'apart', floors: ['mobile-app', 'docs-site'] });
await lineIs('apart', 'Its floors are shared', 'put on two: "Its floors are shared"');
await page.goto(`${base}/?settings=1&section=addons`);
await press('#al-get-pane');
await until(`!!document.querySelector('#as-f--floors')`, 'the setup is open');
eq(await floors('#as-f--floors'), [['All floors', false, false], ['docs-site · shared', false, true], ['mobile-app · shared', false, true], ['site-rebuild · shared', false, true]], 'the setup of one with a window on a floor: all three are held');
eq(await button(), ['Choose a floor', true], 'its button still says "Choose a floor"');
await shot('setup-all-shared');
await press('#as-fl-all');
await until(`(() => { const b = [...document.querySelectorAll('#as-ft button')].at(-1); return !b.disabled; })()`, '"All floors" is the way on');
await press('#as-add');
await until(`!!document.querySelector('#ao-pane')`, 'Pane is added', 20000);
await waitFor(async () => (await rowOf('pane')).all_floors, 'the board has it on all floors');
const views = async () => (await api('/api/addons/view?id=pane')).init.floors.map((f) => f.id).sort();
eq(await views(), [], 'added on all of them, its window is told of no floor');
await guestGone([client]);
eq(await views(), ['docs-site', 'site-rebuild'], 'the guest\'s card opens one building again: its window is told of the two others');

console.log('\none floor on the board, and it is shared');
for (const id of ['apart', 'plain', 'pane']) await api('/api/addons/remove', { id });
for (const c of ['docs-site', 'site-rebuild']) await api('/api/admin/channel/delete', { channel: c, confirm: c });
await page.goto(`${base}/?settings=1&section=addons`);
await press('#al-get-apart');
await until(`!!document.querySelector('#as-f--floors')`, 'the Floors list is drawn for one floor when that one is shared');
eq([await floors('#as-f--floors'), await button()], [[['All floors', false, false], ['mobile-app · shared', false, true]], ['Choose a floor', true]], 'the one floor is not used without a word: the list is drawn, and it is held');
await press('#as-cancel');
await press('#al-get-plain');
await until(`!!document.querySelector('#as-ft')`, 'Plain\'s setup is open');
eq([await J(`!!document.querySelector('#as-f--floors')`), await button()], [false, ['Add', false]], 'one that says nothing of guests has no list there, as ever');

await page.close();
running = false; await host; list.close();
console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} rows`}`);
process.exit(fails ? 1 : 0);
