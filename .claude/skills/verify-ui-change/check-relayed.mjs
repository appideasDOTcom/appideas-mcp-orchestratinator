#!/usr/bin/env node
/**
 * The board's page, served from a relayed origin (contract board.relay), as
 * a remote owner's browser will see it through the service.
 *
 *   run-check-relayed.sh <dir>       # the whole fixture; see there
 *
 * relay-hop.mjs stands in for the app's hop. The browser is on
 * http://b7k2.localhost:<hop port>, never the board's own port. What is read:
 * the floor draws its rooms; a write (Settings ▸ Add building) passes the
 * CSRF lock and its audit row names the remote owner; the floor's event
 * stream opens and carries its first event; an upload streams through; and
 * the folder dialog is refused in the board's words.
 */
import { open } from './drive.mjs';

const base = process.argv[2];
const shots = process.argv[3] ?? '/tmp';
const direct = process.argv[4];
const boardPid = Number(process.argv[5] ?? 0);
const machine = process.argv[6] ?? '';
let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => { total++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) fails++; };
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const until = (page, expr, what, timeout = 10000) => page.waitFor(expr, { timeout })
  .catch(async () => { throw new Error(`${what} — not in ${timeout / 1000} s; body: ${String(await page.evalJs(`document.body.innerText.slice(0, 300)`)).replace(/\s+/g, ' ')}`); });

console.log(`\nthe page at ${base}`);
const p = await open({ base, view: 'floor', floor: '' });
ok(await p.evalJs('location.origin') === base, 'the browser is on the relayed origin', await p.evalJs('location.origin'));
await until(p, `document.querySelectorAll('#floor-rooms [data-channel]').length > 0`, 'the floor draws');
ok(true, 'the floor draws its rooms through the hop');

console.log('\na write passes the lock as the remote owner');
await p.click('#open-settings');
await until(p, `!!document.querySelector('#set-buildings [data-set="building-add"]')`, 'Settings has Buildings');
await p.click('#set-buildings [data-set="building-add"]');
await until(p, `document.activeElement?.id === 'building-new'`, '⊕ opens a row being named');
await p.type('Remote');
await p.click('[data-set="building-save"][data-id="new"]');
await until(p, `window.buildings.list().length === 2`, 'the building is made');
const row = await p.evalJs(`fetch('./api/activity?limit=20').then((r) => r.json()).then((j) => JSON.stringify(j.rows.find((r) => r.kind === 'admin.building.create')))`).then(JSON.parse);
ok(row?.actor === 'Remote Owner (remote)', 'its audit row names the remote owner', JSON.stringify(row));
await p.key('Escape');

console.log('\nthe floor\'s event stream and an upload, through the hop');
// The stream sends an event only when a desk has something going on, and
// this fixture has no host, so what is read is its first bytes, `retry:
// 2000`, arriving while the response is still open: streamed, not buffered
// by the hop until the end. Then EventSource's own open, held for 3 s.
const first = await p.evalJs(`(async () => { const ctl = new AbortController();
  const r = await fetch('./api/floor/stream?desks=' + encodeURIComponent(JSON.stringify([['alpha', 'dev']])), { signal: ctl.signal });
  const rd = r.body.getReader(); const t = setTimeout(() => ctl.abort(), 5000);
  try { const { value } = await rd.read(); clearTimeout(t); ctl.abort(); return r.status + ' ' + r.headers.get('content-type') + ' ' + new TextDecoder().decode(value).trim(); }
  catch (e) { return 'no bytes: ' + e.message; } })()`);
ok(/^200 text\/event-stream retry: 2000$/.test(first), 'the floor\'s event stream sends its first bytes through the hop while it is open', first);
const held = await p.evalJs(`new Promise((res) => { const es = new EventSource('./api/floor/stream?desks=' + encodeURIComponent(JSON.stringify([['alpha', 'dev']])));
  let opened = false; es.onopen = () => { opened = true; };
  es.onerror = () => { es.close(); res('error after open=' + opened); };
  setTimeout(() => { es.close(); res(opened ? 'open 3 s' : 'never opened'); }, 3000); })`);
ok(held === 'open 3 s', 'and an EventSource opens on it and stays open', held);
const up = await p.evalJs(`fetch('./api/floor/upload?name=note.txt&type=text/plain', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x'.repeat(300000) }).then(async (r) => r.status + ' ' + (await r.text()).slice(0, 120))`);
ok(/^200 /.test(up) && /"size":300000/.test(up), 'a 300 KB upload streams through and is staged whole', up);

console.log('\nwhat opens on the board machine\'s screen is refused in words');
const pick = await p.evalJs(`fetch('./api/floor/pick', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"host_id":"h"}' }).then(async (r) => r.status + ' ' + (await r.text()))`);
ok(/^409 /.test(pick) && /relay_local_only/.test(pick) && /Choose the folder from the list/.test(pick), 'the folder dialog: 409, and says to use the list', pick);

console.log('\na desk\'s panel: the handoffs to this machine\'s screen are absent remotely, there at the keyboard');
const links = (page) => page.evalJs(`JSON.stringify([...document.querySelectorAll('#floor-panel .p-links [data-act]')].filter((b) => !b.classList.contains('hidden')).map((b) => b.dataset.act))`).then(JSON.parse);
const openAnn = async (page) => {
  await until(page, `!!document.querySelector('#floor-rooms .desk[data-agent="ann"]')`, 'ann\'s desk is drawn');
  await page.click('#floor-rooms .desk[data-agent="ann"]');
  await until(page, `document.getElementById('floor-panel').dataset.agent === 'ann'`, 'ann\'s panel opens');
  await new Promise((r) => setTimeout(r, 600));
};
const k = await open({ base: `${direct}/?floor=alpha`, view: 'floor', floor: 'alpha' });
await openAnn(k);
const here = await links(k);
ok(here.includes('handback') && here.includes('claude'), 'at the keyboard, ann\'s panel offers Open in VS Code and Open in Claude (the fixture is a desk they apply to)', JSON.stringify(here));
// In front: opening k hid this tab, and at a load over 150 its next fetch went
// unanswered for 30 s, on this tree and on v0.18.6 alike (2026-12-13).
await p.front();
await p.goto(`${base}/?floor=alpha`);
await openAnn(p);
const there = await links(p);
ok(!there.includes('handback') && !there.includes('claude'), 'remotely, neither is drawn', JSON.stringify(there));
// The viewer has also carried `role` since board.relay v4 (M2); the owner's is 'owner' and carries no op.
const viewer = JSON.parse(await p.evalJs(`fetch('./api/floor').then((r) => r.json()).then((j) => JSON.stringify(j.viewer))`));
ok(viewer.remote === true && viewer.name === 'Remote Owner' && viewer.machine === machine && viewer.role !== 'guest' && !('op' in viewer), 'the floor payload says the viewer is remote, by name, and names the board\'s computer', JSON.stringify(viewer));
ok(await k.evalJs(`fetch('./api/floor').then((r) => r.json()).then((j) => JSON.stringify(j.viewer))`) === '{"remote":false}', 'and at the keyboard, not');

console.log('\nwhere the building is, said remotely');
// The check made a second building above ("Remote"), so the header has its
// building button; ⓘ names the board's computer (costmo, 2026-12-02: the bar
// is de-cluttered). One building is test:service's row.
await until(p, `!!document.querySelector('#hdr-group [data-hpop="buildings"]')`, 'the header has its building button');
const where = await p.evalJs(`document.querySelector('#hdr-group [data-hpop="buildings"]').title`);
ok(where.startsWith('Building: Headquarters') && where.includes(`at ${machine}`), 'its hover reads "Headquarters at <the board\'s computer>"', where);
ok(!(await k.evalJs(`document.querySelector('#hdr-group [data-hpop="buildings"]')?.title ?? ''`)).includes(' at '), 'at the keyboard, no machine is named');
await p.press('#about-btn');
await until(p, `!!document.querySelector('#hdr-pop .hp-kv')`, 'ⓘ opens');
ok(await p.evalJs(`document.querySelector('#hdr-pop [data-k="computer"]')?.textContent`) === machine, 'and ⓘ names the computer', await p.evalJs(`document.querySelector('#hdr-pop .hp-kv')?.innerText`));
await p.key('Escape');
await p.shot(`${shots}/relayed-floor.png`, null, { scale: 1 });

console.log('\nthe license is on another computer (0.17.8, service.tunnel v31)');
// The service answers an owner reaching a board that does not hold the
// license 403 license_elsewhere (costmo's "Move license here"). An answer,
// not an outage: said at once, no "Reconnecting…" freeze, polled on the
// held schedule, gone when the license moves.
{
  const hopSet = async (body) => (await fetch(`${base}/__hop/away`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  await p.front();
  await hopSet({ license: { name: 'Studio PC', online: true } });
  const refAt = Date.now();
  await until(p, `!document.getElementById('board-down').classList.contains('hidden')`, 'the refusal is said', 15000);
  ok(Date.now() - refAt < 8000, 'said at once, not after a two-minute freeze', `${Date.now() - refAt} ms`);
  const words = await p.evalJs(`document.getElementById('board-down').textContent`);
  ok(words === `Your seat is on Studio PC. To use ${machine} from here, choose Move seat here in its Orchestratinator app\u2019s Settings.`, 'it names the computer the license is on, and this board\'s', words);
  let froze = false;
  for (let i = 0; i < 12; i++) { if (await p.evalJs(`!!document.getElementById('freeze')`)) froze = true; await new Promise((r) => setTimeout(r, 500)); }
  ok(!froze, 'and no "Reconnecting…" freeze stands over it (sampled for 6 s)');
  ok(await p.evalJs(`document.body.classList.contains('board-down')`), 'the floor is dimmed under it');
  await hopSet({ license: { name: 'Studio PC', online: true } });   // counts from here
  await new Promise((r) => setTimeout(r, 20000));
  const asked = await (await fetch(`${base}/__hop/away`)).json();
  const n = ['/api/floor', '/api/state', '/api/activity'].reduce((s, k) => s + (asked.asked[k] ?? 0), 0);
  ok(n >= 1 && n <= 8, 'it polls on the held schedule, not at full pace and not never', `${n} polls in 20 s`);
  await hopSet({ license: { name: 'Studio PC', online: false } });
  await until(p, `/which is offline/.test(document.getElementById('board-down').textContent)`, 'an offline licensed computer is said', 25000);
  ok(/^Your seat is on Studio PC, which is offline\./.test(await p.evalJs(`document.getElementById('board-down').textContent`)), 'and says the licensed computer is offline when it is');
  await hopSet({});
  const movedAt = Date.now();
  await until(p, `document.getElementById('board-down').classList.contains('hidden')`, 'the license moved here: the line goes', 25000);
  ok(Date.now() - movedAt < 22000, 'with no click, within the longest hold', `${Date.now() - movedAt} ms`);

  // The board view (QA's L2 on b487843): the floor does not poll there, so
  // app.js's own refusal is the one said, in the same words.
  const noFreezeFor = async (ms) => { let f = false; for (let i = 0; i < ms / 500; i++) { if (await p.evalJs(`!!document.getElementById('freeze')`)) f = true; await new Promise((r) => setTimeout(r, 500)); } return !f; };
  await p.evalJs(`document.querySelector('#hdr-group [data-view="board"], [data-view="board"]').click(), 1`);
  await until(p, `!document.body.classList.contains('view-floor')`, 'the fixture: the board view', 10000);
  await hopSet({ license: { name: 'Studio PC', online: true } });
  await until(p, `!document.getElementById('board-down').classList.contains('hidden')`, 'the board view says the refusal', 15000);
  const bw = await p.evalJs(`document.getElementById('board-down').textContent`);
  ok(bw === `Your seat is on Studio PC. To use ${machine} from here, choose Move seat here in its Orchestratinator app’s Settings.`, 'on the board view too, in the same words', bw);
  ok(await noFreezeFor(6000), 'and no "Reconnecting…" freeze there either (sampled for 6 s)');
  // Then the board goes away for real (QA's N1 on d606a2d): the license
  // words go, and the outage is said as one, by its freeze. Past the 15 s
  // hold a refusal sets.
  await hopSet({ away: true });
  await until(p, `!!document.getElementById('freeze')`, 'the board view: a real outage after the refusal freezes the page', 30000);
  ok(!/Your seat is on/.test(await p.evalJs(`document.getElementById('board-down').textContent`)), 'and the license words are gone from the board view', await p.evalJs(`document.getElementById('board-down').textContent`));
  ok(/^Reconnecting to /.test(await p.evalJs(`document.querySelector('#freeze .freeze-toast')?.textContent ?? ''`)), 'the outage is said as one, "Reconnecting to <computer>…"');
  await hopSet({ license: { name: 'Studio PC', online: true } });
  await until(p, `/Your seat is on/.test(document.getElementById('board-down').textContent) && !document.getElementById('freeze')`, 'the board view: refused again, the words are back and the freeze lifts', 30000);
  await hopSet({});
  await until(p, `document.getElementById('board-down').classList.contains('hidden')`, 'the board view: the license moved here, the line goes', 25000);
  await p.evalJs(`document.querySelector('#hdr-group [data-view="floor"], [data-view="floor"]').click(), 1`);
  await until(p, `document.body.classList.contains('view-floor')`, 'the fixture: back on the floor view', 10000);

  // Auto-refresh off (QA's L-c pin): app.js polls nothing by its timer, so
  // the floor's poll is the only thing saying the board answered.
  await p.evalJs(`setAutoRefresh(false), 1`);
  await hopSet({ license: { name: 'Studio PC', online: true } });
  await until(p, `!document.getElementById('board-down').classList.contains('hidden')`, 'auto-refresh off: the refusal is said', 15000);
  ok(await noFreezeFor(8000), 'with auto-refresh off, the floor\'s own poll keeps the freeze away (sampled for 8 s)');
  await hopSet({});
  await until(p, `document.getElementById('board-down').classList.contains('hidden')`, 'auto-refresh off: the line goes once the license moves', 25000);
  await p.evalJs(`setAutoRefresh(true), 1`);
}

console.log('\na relayed board that is away is polled less (task 397)');
// The hop answers as the service's relay does while the board's computer is
// off (503 board_offline) and counts what it is asked. desktop-dev measured
// a guest's floor page at 18 requests per 10 s for as long as the owner was
// away. The first three misses are followed at pace, the next three wait
// 5 s each, then one poll per 15 s; the count is taken after that has set in.
const hop = async (body) => (await fetch(`${base}/__hop/away`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const polls = (a) => ['/api/floor', '/api/state', '/api/activity'].reduce((n, k) => n + (a[k] ?? 0), 0);
// `p` has been behind `k` since `k` opened, so it is `hidden`: Chrome
// throttles a hidden tab's timers, and these rows count timers. In front,
// they measure the page's hold and not the browser's background budget.
await p.front();
await until(p, `!document.hidden`, 'the fixture: the relayed page is the tab in front');
ok(await p.evalJs(`document.visibilityState`) === 'visible', 'the fixture: the relayed page is visible, so its timers are not throttled', await p.evalJs(`document.visibilityState`));
await hop({ away: false });
await sleep(10000);
const online = polls((await hop()).asked);
ok(online >= 9, 'the fixture: with the board answering, the page polls at its usual pace', `${online} polls in 10 s`);
await hop({ away: true });
const awayAt = Date.now();
// 0.17.6 (costmo's item 4, app.js freezePlan): a page that loses its board
// freezes for two minutes, "Reconnecting to <computer>…", before it says
// the board is offline. QA found this row still waiting 15 s for the
// offline line (0.17.6 review). There is no seam for the two minutes, so the
// row waits for them once, while the poll count below runs.
await until(p, `!!document.getElementById('freeze')`, 'the page freezes over the away board', 15000);
ok((await p.evalJs(`document.querySelector('#freeze .freeze-toast')?.textContent ?? ''`)) === `Reconnecting to ${machine}\u2026`, 'the page freezes, naming the board\'s computer', await p.evalJs(`document.querySelector('#freeze .freeze-toast')?.textContent`));
ok(await p.evalJs(`document.getElementById('board-down').classList.contains('hidden')`), 'and says nothing of offline yet: that waits for the two minutes');
await sleep(26000);                      // past the three full-pace misses and the three held 5 s
await hop({ away: true });               // counts from here
await sleep(30000);
const awayPolls = polls((await hop()).asked);
ok(awayPolls <= 8, 'with the board away, the page asks for it a few times in 30 s where it asked dozens', `${awayPolls} polls in 30 s (at the usual pace about ${online * 3})`);
ok(awayPolls >= 1, 'and still asks: it is how it learns the board is back', `${awayPolls} polls in 30 s`);
await until(p, `!document.getElementById('board-down').classList.contains('hidden')`, 'the page says the board is offline, at two minutes', Math.max(15000, 140000 - (Date.now() - awayAt)));
ok(Date.now() - awayAt >= 115000, 'the offline line comes at the two minutes, not before', `${Date.now() - awayAt} ms after the board went away`);
ok(/computer is offline/.test(await p.evalJs(`document.getElementById('board-down').textContent`)), 'the page says the board\'s computer is offline, in the service\'s meaning', await p.evalJs(`document.getElementById('board-down').textContent`));
// The floor's own poll can draw the line up to half a second ahead of the
// freeze's timer (drawFreeze, every 500 ms): read once at that moment, this
// row was red (2026-12-13).
await until(p, `!document.getElementById('freeze')`, 'and the freeze has lifted for it', 3000);
await hop({ away: false });
const t0 = Date.now();
await until(p, `document.getElementById('board-down').classList.contains('hidden')`, 'the page sees the board back', 25000);
ok(Date.now() - t0 < 22000, 'the board back, the page says so within its longest hold', `${Date.now() - t0} ms`);
await sleep(1000);
await hop({ away: false });
await sleep(10000);
const again = polls((await hop()).asked);
ok(again >= 9, 'and polls at its usual pace again', `${again} polls in 10 s`);

console.log('\nthe board goes away under an open page');
ok(boardPid > 0, 'the fixture named the board\'s pid');
process.kill(boardPid, 'SIGTERM');
const goneAt = Date.now();
await until(p, `!!document.getElementById('freeze')`, 'the page freezes over the gone board', 15000);
ok(/^Reconnecting to /.test(await p.evalJs(`document.querySelector('#freeze .freeze-toast')?.textContent ?? ''`)), 'the page freezes first, "Reconnecting to <computer>…"');
await until(p, `!document.getElementById('board-down').classList.contains('hidden')`, 'the page says the board is gone, at two minutes', 140000);
ok(Date.now() - goneAt >= 115000, 'and says it is gone only at the two minutes', `${Date.now() - goneAt} ms`);
const down = await p.evalJs(`document.getElementById('board-down').textContent`);
ok(/isn.t answering/.test(down) && /Nothing can be sent/.test(down), 'a line over the page says the board isn\'t answering and nothing can be sent', down);
await until(p, `document.querySelector('#floor-panel [data-act="send"]').disabled`, 'Send goes dim');
ok(await p.evalJs(`document.querySelector('#floor-panel [data-act="send"]').disabled`), 'ann\'s Send is dimmed');
ok(await p.evalJs(`document.getElementById('p-text').placeholder`) === down, 'and the box says the same words', await p.evalJs(`document.getElementById('p-text').placeholder`));
ok(await p.evalJs(`document.body.classList.contains('board-down')`), 'and the floor is dimmed');
ok(await p.evalJs(`document.querySelector('#floor-panel .p-hint').textContent.trim()`) === '', 'the hint under the box guesses nothing about the desk\'s host', await p.evalJs(`document.querySelector('#floor-panel .p-hint').textContent`));
await p.shot(`${shots}/relayed-board-down.png`, null, { scale: 1 });

console.log(fails ? `\nFAIL · ${fails} of ${total} red` : `\nPASS · ${total} of ${total}`);
process.exit(fails ? 1 : 0);
