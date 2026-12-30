#!/usr/bin/env node
/**
 * Buildings on the page (the service round, 2026-11-24; docs/service/plan.md).
 *
 *   run-check-buildings.sh <dir>       # the whole fixture; see there
 *
 * What a person does and reads, on a board with three floors (alpha, beta,
 * gamma) seeded as agents make them:
 * - With one building the header has no picker and every floor is on the
 *   floor, as before buildings.
 * - Settings ▸ Buildings: Add building "Lab", and the header grows a chip
 *   each. Headquarters' Delete is dimmed (the default), and so is Lab's once a
 *   floor is in it. A taken name is refused in the section's own words.
 * - A floor's select moves it to Lab. On Headquarters the floor shows alpha and
 *   gamma only, and the totals line counts two floors. A click on the Lab
 *   chip shows beta alone, the address says ?building=, and a reload stays.
 * - The board view shows the same building's cards.
 * - A rename shows on the chip at once.
 *
 * The section as costmo redrew it (2026-11-27): no add field until the
 * circled + is pressed; the name is text until ✎, saved on Return, put back
 * on Escape (and Escape does not close the dialog); a refused name keeps
 * its field; the default is a checkmark that moves, and floors stay where
 * they were; the section folds and stays folded. The app's two settings
 * views (?settings=1&section=general|buildings) each draw their own part.
 * And the header since 2026-12-02 (costmo's list, site-designer's sheets):
 * the building is a button naming it, with a popout of rows; the boards
 * this operator was invited into (window.orchBoards.set) are an icon and a
 * popout, a click on a row asking the app to open it; people connected and
 * phones (window.orchSharing.set, the board's `guests`) are icons with a
 * colour and a glyph each, their buttons handed back to the app; and ⓘ
 * holds what the bar used to print.
 */
import { open } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8957';
const shots = process.argv[3] ?? '/tmp';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => { total++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) fails++; };
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const until = (page, expr, what, timeout = 10000) => page.waitFor(expr, { timeout })
  .catch(async () => { throw new Error(`${what} — not in ${timeout / 1000} s; body: ${String(await page.evalJs(`document.body.innerText.slice(0, 300)`)).replace(/\s+/g, ' ')}`); });

const rooms = (page) => page.evalJs(`JSON.stringify([...document.querySelectorAll('#floor-rooms [data-channel]')].map((n) => n.dataset.channel).filter((v, i, a) => a.indexOf(v) === i).sort())`).then(JSON.parse);
// The header's building button (costmo, 2026-12-02): its label, and its
// popout's rows as [name, shown]. Read by opening the popout with a real
// press and closing it with Escape, as a person would.
const bldButton = (page) => page.evalJs(`document.querySelector('#hdr-group [data-hpop="buildings"] .ib-lbl')?.textContent ?? null`);
async function chips(page) {
  if (!(await page.evalJs(`!!document.querySelector('#hdr-group [data-hpop="buildings"]')`))) return [];
  if (await page.evalJs(`document.getElementById('hdr-pop').hidden`)) await page.press('#hdr-group [data-hpop="buildings"]');
  await until(page, `!document.getElementById('hdr-pop').hidden && !!document.querySelector('#hdr-pop [data-building]')`, 'the building popout opens');
  const rows = JSON.parse(await page.evalJs(`JSON.stringify([...document.querySelectorAll('#hdr-pop [data-building]')].map((a) => [a.querySelector('.hp-nm').textContent, a.classList.contains('on')]))`));
  await page.key('Escape');
  await until(page, `document.getElementById('hdr-pop').hidden`, 'Escape closes it');
  return rows;
}
/** Show a building the way a person does: the button, then its row. */
async function pickBuilding(page, id) {
  await page.press('#hdr-group [data-hpop="buildings"]');
  await until(page, `!!document.querySelector('#hdr-pop [data-building=${JSON.stringify(id)}]')`, 'the building popout lists it');
  await page.press(`#hdr-pop [data-building="${id}"]`);
}
const cards = (page) => page.evalJs(`JSON.stringify([...document.querySelectorAll('#channels [data-channel-card], #channels .channel h3, #channels .channel .ch-name')].map((n) => n.textContent.trim()))`).then(JSON.parse);

console.log('\none building: as before');
const p = await open({ base, view: 'floor', floor: '' });
await until(p, `document.querySelectorAll('#floor-rooms [data-channel]').length > 0`, 'the floor draws its rooms');
await until(p, `new Set([...document.querySelectorAll('#floor-rooms [data-channel]')].map((n) => n.dataset.channel)).size === 3`, 'all three floors are drawn');
ok(JSON.stringify(await rooms(p)) === '["alpha","beta","gamma"]', 'every floor is on the floor', JSON.stringify(await rooms(p)));
ok((await chips(p)).length === 0 && await p.evalJs(`getComputedStyle(document.getElementById('hdr-group')).display === 'none' && document.getElementById('hdr-div').hidden`), 'and the header has no building button, and no divider before board/floor');

console.log('\nSettings ▸ Buildings: add one');
await p.click('#open-settings');
await until(p, `!!document.querySelector('#set-buildings [data-set="building-add"]')`, 'Settings has a Buildings section with its ⊕');
ok(!(await p.evalJs(`!!document.querySelector('#building-new')`)), 'no add field shows until ⊕ is pressed');
ok(await p.evalJs(`document.querySelector('[data-set="building-delete"]').disabled`), 'Headquarters\' trash can is dimmed: it is the default');
ok(await p.evalJs(`!!document.querySelector('[data-building-row] .bld-default.on') && !document.querySelector('[data-building-row] input')`), 'its checkmark is on, and its name is text, not a field');
await p.press('#set-buildings [data-set="building-add"]');
await until(p, `document.activeElement?.id === 'building-new'`, '⊕ opens a row already being named');
await p.type('Lab');
await p.key('Enter', { text: '\r' });
await until(p, `document.querySelectorAll('#set-buildings [data-building-row]').length === 2 && !document.querySelector('#building-new')`, 'Return makes it: two rows, and the add row gone');
await until(p, `!!document.querySelector('#hdr-group [data-hpop="buildings"]')`, 'the header grows a building button');
ok(await bldButton(p) === 'Headquarters' && !(await p.evalJs(`document.getElementById('hdr-div').hidden`)), 'it names the building shown, with the divider after it', await bldButton(p));
await p.key('Escape');
await until(p, `!document.getElementById('settings-dlg').open`, 'Settings closes, to read the header');
ok(JSON.stringify(await chips(p)) === '[["Headquarters",true],["Lab",false]]', 'its popout: Headquarters marked, Lab under it', JSON.stringify(await chips(p)));
await p.click('#open-settings');
await until(p, `!!document.querySelector('#set-buildings [data-set="building-add"]')`, 'Settings again');
ok(await p.evalJs(`document.querySelectorAll('#set-buildings [data-set-floor-building]').length === 3`), 'each floor has a building select');
await p.press('#set-buildings [data-set="building-add"]');
await until(p, `document.activeElement?.id === 'building-new'`, 'the add row again');
await p.type('lab');
await p.press('[data-set="building-save"][data-id="new"]');
await until(p, `!document.querySelector('#set-buildings .set-bld-err').hidden`, 'a taken name is refused in the section');
ok(/already a building called "Lab"/.test(await p.evalJs(`document.querySelector('#set-buildings .set-bld-err').textContent`)), 'in the board\'s words', await p.evalJs(`document.querySelector('#set-buildings .set-bld-err').textContent`));
ok(await p.evalJs(`document.querySelector('#building-new')?.value === 'lab'`), 'and the field stays, holding what was typed, to be fixed');
// A poll asked before the last change lands while the row is open and
// focus is on ✓, not in the field: the section is drawn from that older
// state. What was typed, and the refusal, must survive it (a gate red at
// 7194e2f, 1 of 4 runs; made certain here by drawing the older state).
await p.evalJs(`document.activeElement?.blur?.(); document.querySelector('[data-set="building-save"][data-id="new"]').focus(); ui.state = { ...ui.state, buildings: ui.state.buildings.slice(0, 1) }; renderBuildingsSection(); true`);
ok(await p.evalJs(`document.querySelector('#building-new')?.value === 'lab' && !document.querySelector('#set-buildings .set-bld-err').hidden`), 'and a poll from before drawn under it keeps both the typed name and the refusal', await p.evalJs(`JSON.stringify([document.querySelector('#building-new')?.value, document.querySelector('#set-buildings .set-bld-err')?.hidden])`));
await p.evalJs(`getJson('./api/state').then((st) => { ui.state = st; renderBuildingsSection(); return true; })`);
await p.evalJs(`document.querySelector('#building-new').focus()`);
await p.key('Escape');
await until(p, `!document.querySelector('#building-new')`, 'Escape leaves the add row');
ok(await p.evalJs(`document.getElementById('settings-dlg').open`), 'and does not close Settings');
ok(await p.evalJs(`document.querySelector('#set-buildings .set-bld-err').hidden`), 'the refusal goes with it');

console.log('\nmove a floor, then walk between buildings');
const labId = await p.evalJs(`window.buildings.list().find((b) => b.name === 'Lab').id`);
await p.evalJs(`(() => { const s = document.querySelector('[data-set-floor-building="beta"]'); s.value = ${JSON.stringify(labId)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
await until(p, `[...document.querySelectorAll('#set-buildings [data-building-row]')].some((r) => r.textContent.includes('1 floor') && r.dataset.buildingRow === ${JSON.stringify(labId)})`, 'Lab says it holds one floor');
ok(await p.evalJs(`document.querySelector('[data-set="building-delete"][data-id=${JSON.stringify(labId)}]').disabled`), 'and its Delete is dimmed now');
await p.shot(`${shots}/buildings-settings.png`, '#settings-dlg', { scale: 1 });
await p.key('Escape');
await until(p, `!document.getElementById('settings-dlg').open`, 'Settings closes');
await until(p, `new Set([...document.querySelectorAll('#floor-rooms [data-channel]')].map((n) => n.dataset.channel)).size === 2`, 'Headquarters\' floor redraws without beta');
ok(JSON.stringify(await rooms(p)) === '["alpha","gamma"]', 'Headquarters shows alpha and gamma', JSON.stringify(await rooms(p)));
ok(/^2 floors · /.test(await p.evalJs(`document.getElementById('floor-totals').textContent`)), 'and its totals count two floors', await p.evalJs(`document.getElementById('floor-totals').textContent`));
await pickBuilding(p, labId);
await until(p, `new Set([...document.querySelectorAll('#floor-rooms [data-channel]')].map((n) => n.dataset.channel)).size === 1`, 'Lab draws one floor');
ok(JSON.stringify(await rooms(p)) === '["beta"]', 'Lab shows beta alone', JSON.stringify(await rooms(p)));
ok(await bldButton(p) === 'Lab' && JSON.stringify(await chips(p)) === '[["Headquarters",false],["Lab",true]]', 'the button says Lab, and its row is marked', JSON.stringify([await bldButton(p), await chips(p)]));
ok(new URLSearchParams(await p.evalJs('location.search')).get('building') === labId, 'the address names the building', await p.evalJs('location.search'));
ok(/^1 floor · /.test(await p.evalJs(`document.getElementById('floor-totals').textContent`)), 'the totals count its one floor', await p.evalJs(`document.getElementById('floor-totals').textContent`));
await p.shot(`${shots}/buildings-lab.png`, null, { scale: 1 });
await p.goto(await p.evalJs('location.href'));
await until(p, `!!document.querySelector('#hdr-group [data-hpop="buildings"]') && document.querySelectorAll('#floor-rooms [data-channel]').length > 0`, 'the reload draws');
await sleep(500);
ok(JSON.stringify(await rooms(p)) === '["beta"]' && JSON.stringify(await chips(p)) === '[["Headquarters",false],["Lab",true]]', 'a reload stays in Lab', JSON.stringify([await rooms(p), await chips(p)]));

console.log('\nthe board view is the same building');
await p.click('[data-view="board"]');
await until(p, `document.body.classList.contains('view-board') || !document.body.classList.contains('view-floor')`, 'the board view is on');
await sleep(800);
const boardText = await p.evalJs(`document.getElementById('channels').innerText`);
ok(boardText.includes('beta') && !boardText.includes('alpha') && !boardText.includes('gamma'), 'its cards are Lab\'s floor alone', boardText.slice(0, 120).replace(/\s+/g, ' '));
await pickBuilding(p, await p.evalJs(`window.buildings.list().find((b) => b.name === 'Headquarters').id`));
await sleep(1200);
const boardMain = await p.evalJs(`document.getElementById('channels').innerText`);
ok(boardMain.includes('alpha') && boardMain.includes('gamma') && !boardMain.includes('beta'), 'and Headquarters\' row shows its own', boardMain.slice(0, 120).replace(/\s+/g, ' '));

console.log('\na rename: ✎, Escape puts it back, Return keeps it');
await p.click('#open-settings');
await until(p, `!!document.querySelector('[data-set="building-edit"][data-id=${JSON.stringify(labId)}]')`, 'the section is drawn');
await p.press(`[data-set="building-edit"][data-id="${labId}"]`);
await until(p, `document.activeElement?.matches('[data-building-name=${JSON.stringify(labId)}]')`, '✎ makes the name a field, focused');
await p.type('Nope');
await p.key('Escape');
await until(p, `!document.querySelector('[data-building-name=${JSON.stringify(labId)}]')`, 'Escape leaves the field');
ok(await p.evalJs(`document.querySelector('[data-building-label=${JSON.stringify(labId)}]').textContent === 'Lab' && document.getElementById('settings-dlg').open`), 'the name is as it was, and Settings is still open');
await p.press(`[data-set="building-edit"][data-id="${labId}"]`);
await until(p, `document.activeElement?.matches('[data-building-name=${JSON.stringify(labId)}]')`, '✎ again');
await p.type('Workshop');
await p.key('Enter', { text: '\r' });
await until(p, `window.buildings.list().some((b) => b.name === 'Workshop')`, 'the page has Workshop');
await until(p, `document.querySelector('[data-building-label=${JSON.stringify(labId)}]')?.textContent === 'Workshop'`, 'and the row, as text again');

console.log('\nthe default is a checkmark that moves, and floors stay where they are');
await p.press(`[data-set="building-default"][data-id="${labId}"]`);
await until(p, `!!document.querySelector('[data-building-row=${JSON.stringify(labId)}] .bld-default.on')`, 'Workshop\'s checkmark is on');
ok(await p.evalJs(`document.querySelectorAll('#set-buildings .bld-default.on').length === 1`), 'and only Workshop\'s');
ok(await p.evalJs(`!document.querySelector('[data-set="building-delete"][data-id=${JSON.stringify(labId)}]') || document.querySelector('[data-set="building-delete"][data-id=${JSON.stringify(labId)}]').disabled`), 'the default\'s trash can is dimmed');
const where = await p.evalJs(`JSON.stringify([...document.querySelectorAll('[data-set-floor-building]')].map((s) => [s.dataset.setFloorBuilding, s.value === ${JSON.stringify(labId)}]))`);
ok(where === '[["alpha",false],["beta",true],["gamma",false]]', 'alpha and gamma stayed in Headquarters', where);
const hqId = await p.evalJs(`[...document.querySelectorAll('[data-set="building-default"]')].map((b) => b.dataset.id)[0]`);
await p.press(`[data-set="building-default"][data-id="${hqId}"]`);
await until(p, `!!document.querySelector('[data-building-row=${JSON.stringify(hqId)}] .bld-default.on')`, 'and back to Headquarters');

console.log('\nthe section folds, and stays folded');
await p.press('#set-buildings button.fold');
await until(p, `document.querySelector('#set-bld-body').hidden`, 'folded');
ok(await p.evalJs(`document.querySelector('#set-buildings button.fold').getAttribute('aria-expanded') === 'false'`), 'the toggle says so');
await p.key('Escape');
await until(p, `!document.getElementById('settings-dlg').open`, 'Settings closes');
await p.click('#open-settings');
await until(p, `!!document.querySelector('#set-buildings')`, 'Settings again');
ok(await p.evalJs(`document.querySelector('#set-bld-body').hidden`), 'still folded');
await p.press('#set-buildings [data-set="building-add"]');
await until(p, `document.activeElement?.id === 'building-new' && !document.querySelector('#set-bld-body').hidden`, '⊕ on a folded section opens it to the new row');
await p.key('Escape');
await sleep(200);
await p.shot(`${shots}/buildings-section.png`, '#set-buildings', { scale: 2 });
await p.key('Escape');

console.log('\nthe app\'s settings views draw their own parts');
const g = await open({ base: `${base}/?settings=1&section=general`, ready: `!!document.querySelector('#set-page #set-auto')` });
ok(await g.evalJs(`!!document.querySelector('#set-page #set-auto') && !document.querySelector('#set-page #set-buildings')`), 'section=general: auto-refresh, and no Buildings');
await g.goto(`${base}/?settings=1&section=buildings`);
await until(g, `!!document.querySelector('#set-page #set-buildings')`, 'section=buildings draws Buildings');
ok(await g.evalJs(`!document.querySelector('#set-page #set-auto') && document.querySelectorAll('#set-page .set-tool').length === 1`), 'and nothing else');
// Edges on the app's page (OR-125): what is drawn, not the box, so side
// padding shows; the right one from the page's width without a scrollbar,
// which on Windows takes 15 px of the window.
if (await g.evalJs(`document.querySelector('#set-bld-body').hidden`)) await g.press('#set-buildings button.fold');
const edges = await g.evalJs(`JSON.stringify((() => {
  const w = document.documentElement.clientWidth;
  const of = (first, last) => [Math.round(first.getBoundingClientRect().left * 10) / 10, Math.round((w - last.getBoundingClientRect().right) * 10) / 10];
  const sub = document.querySelector('#set-page .set-bld-sub');
  return {
    heading: sub ? of(sub, sub) : null,
    buildings: [...document.querySelectorAll('#set-page .set-bld')].map((r) => of(r.firstElementChild, r.lastElementChild)),
    floors: [...document.querySelectorAll('#set-page .set-bld-floor')].map((r) => of(r.firstElementChild, r.lastElementChild)),
  };
})())`).then(JSON.parse);
ok(edges.buildings.length === 2 && edges.floors.length === 3 && [edges.heading, ...edges.buildings, ...edges.floors].every((e) => e?.[0] === 28 && e[1] === 28),
  'with two buildings the heading, each building\'s row and each floor\'s row stand 28 px in from both sides of the page', JSON.stringify(edges));
await g.shot(`${shots}/settings-buildings-view.png`, '#set-page', { scale: 2 });
await g.close();

console.log('\nthe boards this operator was invited into: an icon and its popout (costmo, 2026-12-02)');
await p.click('[data-view="floor"]');
ok(await p.evalJs(`!document.querySelector('#hdr-group [data-hpop="boards"]')`), 'none said: no icon');
await p.evalJs(`window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; }; window.orchBoards.set([
  { id: 'brd_a', name: "Pat's Mac", state: 'available', owner: 'Pat', where: ['Studio'] },
  { id: 'brd_b', name: 'Studio', label: 'Design team', state: 'blocked', why: 'The owner turned sharing off.' },
  { id: 'brd_c', name: 'Garage', state: 'unknown' } ])`);
await until(p, `!!document.querySelector('#hdr-group [data-hpop="boards"]')`, 'an icon in the header');
const order = await p.evalJs(`JSON.stringify([...document.querySelectorAll('#hdr-group [data-hpop]')].map((b) => b.dataset.hpop))`);
ok(order === '["boards","buildings"]', 'left of the building, which stays rightmost', order);
ok(await p.evalJs(`!document.getElementById('guest-boards')`), 'and no row of pills under the header');
await p.press('#hdr-group [data-hpop="boards"]');
await until(p, `!document.getElementById('hdr-pop').hidden && document.querySelectorAll('#hdr-pop [data-guest-board]').length === 3`, 'its popout lists a row each');
const rowsC = await p.evalJs(`JSON.stringify([...document.querySelectorAll('#hdr-pop [data-guest-board]')].map((r) => [r.querySelector('.hp-gl').textContent, r.querySelector('.hp-nm').textContent, r.querySelector('.hp-sub')?.textContent ?? '']))`);
ok(rowsC === JSON.stringify([['✓', "Pat's Mac", 'Pat · Studio'], ['!', 'Design team', 'not available'], ['–', 'Garage', 'not connected yet']]), 'each with its state\'s glyph, the label over the name, whose and where', rowsC);
const geo = await p.evalJs(`(() => { const b = document.querySelector('#hdr-group [data-hpop="boards"]').getBoundingClientRect(); const q = document.getElementById('hdr-pop').getBoundingClientRect(); return JSON.stringify({ under: q.top >= b.bottom && q.top - b.bottom < 16, onScreen: q.left >= 0 && q.right <= innerWidth }); })()`);
ok(geo === '{"under":true,"onScreen":true}', 'hung under its button, on the screen', geo);
ok(await p.evalJs(`document.querySelector('#hdr-group [data-hpop="boards"]').classList.contains('open') && document.querySelector('#hdr-group [data-hpop="boards"]').getAttribute('aria-expanded') === 'true'`), 'its button is tinted open, and says so');
await p.shot(`${shots}/header-boards.png`, null, { scale: 1 });
await p.press('#hdr-pop [data-guest-board="brd_a"]');
await until(p, `window.__opened.length === 1`, 'a click asks the app');
ok(await p.evalJs(`window.__opened[0]`) === '/?guest_board=brd_a', 'to open that board', await p.evalJs(`window.__opened[0]`));
ok(await p.evalJs(`document.getElementById('hdr-pop').hidden`), 'and the popout closes');
await p.press('#hdr-group [data-hpop="buildings"]');
await until(p, `!!document.querySelector('#hdr-pop [data-building]')`, 'the building popout');
ok(await p.evalJs(`!document.querySelector('#hdr-pop [data-guest-board]') && document.querySelectorAll('[data-hpop].open').length === 1`), 'one popout at a time');
await p.press('#floor');
await until(p, `document.getElementById('hdr-pop').hidden`, 'a click elsewhere closes it');

console.log('\nin a window on one of those boards, its row is a label, and the title says whose');
await p.evalJs(`window.__opened = []; window.orchBoards.set([
  { id: 'brd_a', name: "Pat's Mac", state: 'available', here: true },
  { id: 'brd_b', name: 'Studio', state: 'available' } ])`);
await p.press('#hdr-group [data-hpop="boards"]');
await until(p, `!!document.querySelector('#hdr-pop .hp-row.here')`, 'the board here is drawn');
ok(await p.evalJs(`document.querySelector('#hdr-pop .hp-row.here').tagName === 'DIV' && document.querySelector('#hdr-pop .hp-row.here').getAttribute('aria-current') === 'page' && /here/i.test(document.querySelector('#hdr-pop .hp-row.here .hp-here').textContent)`), 'it is no button: a label reading HERE, current');
await p.press('#hdr-pop .hp-row.here');
await sleep(400);
ok(await p.evalJs(`window.__opened.length === 0`), 'a click on it opens nothing', await p.evalJs(`JSON.stringify(window.__opened)`));
await p.press('#hdr-pop [data-guest-board="brd_b"]');
await until(p, `window.__opened.length === 1`, 'the other board still opens');
await until(p, `document.title.endsWith(" · Pat's Mac")`, 'the window\'s title names the board, after the floor');
ok(true, `title: ${await p.evalJs('document.title')}`);
console.log('\nyour own boards on other computers (0.17.6, `mine: true`): first, as any row; offline muted');
await p.evalJs(`window.__opened = []; window.orchBoards.set([
  { id: 'own_on', name: 'Studio Mac', label: 'Studio Mac', state: 'available', why: 'Studio Mac: Online', owner: 'Chris', where: [], mine: true },
  { id: 'own_off', name: 'Old PC', label: 'Old PC', state: 'unknown', why: 'Old PC: Offline', owner: 'Chris', where: [], mine: true, last_seen: new Date(Date.now() - 2 * 3600e3 - 60e3).toISOString() },
  { id: 'brd_b', name: 'Studio', label: 'Design team', state: 'available', owner: 'Pat', where: ['Studio'] } ])`);
await p.press('#hdr-group [data-hpop="boards"]');
await until(p, `document.querySelectorAll('#hdr-pop [data-guest-board]').length === 3`, 'the popout with his own boards');
ok(await p.evalJs(`document.querySelector('#hdr-pop h3').textContent`) === 'Boards', 'its title is "Boards" (site-designer)');
ok(await p.evalJs(`document.querySelector('#hdr-pop [data-guest-board="own_on"] .hp-sub').textContent`) === 'Yours' && /^Yours · offline · last seen 2 hours ago$/.test(await p.evalJs(`document.querySelector('#hdr-pop [data-guest-board="own_off"] .hp-sub').textContent`)), 'his own rows read "Yours" and "Yours · offline · last seen 2 hours ago"');
ok(await p.evalJs(`getComputedStyle(document.querySelector('#hdr-pop [data-guest-board="own_off"]')).opacity === '1' && getComputedStyle(document.querySelector('#hdr-pop [data-guest-board="own_off"] .hp-nm')).color === getComputedStyle(document.querySelector('#hdr-pop [data-guest-board="brd_b"] .hp-sub')).color`), 'the offline row is muted by colour (the second line\'s ink), not by opacity');
ok(await p.evalJs(`!!document.querySelector('#hdr-pop [data-guest-board="own_on"][data-gb="open"]') && !document.querySelector('#hdr-pop [data-guest-board="own_off"][data-gb="open"]') && document.querySelector('#hdr-pop [data-guest-board="own_off"]').getAttribute('aria-disabled') === 'true'`), 'the online one opens, the offline one is muted and opens nothing');
for (const theme of ['light', 'dark']) { await p.scheme(theme); await sleep(300); await p.shot(`${shots}/header-boards-mine-${theme}.png`, '#hdr-pop', { scale: 2, pad: 16 }); }
await p.scheme('light');
await p.press('#hdr-pop [data-guest-board="own_off"]');
await sleep(400);
ok(await p.evalJs(`window.__opened.length === 0`), 'a click on the offline one asks the app for nothing', await p.evalJs(`JSON.stringify(window.__opened)`));
await p.press('#hdr-pop [data-guest-board="own_on"]');
await until(p, `window.__opened.length === 1`, 'the online one asks the app');
ok(await p.evalJs(`window.__opened[0]`) === '/?guest_board=own_on', 'to open it, as any board', await p.evalJs(`window.__opened[0]`));

await p.evalJs(`window.orchBoards.set([])`);
await until(p, `!document.title.includes("Pat's Mac")`, 'and without it, the app\'s name comes back');
ok(await p.evalJs(`!document.querySelector('#hdr-group [data-hpop="boards"]')`), 'an empty list takes the icon away');

console.log('\npeople connected to you, and phones (the app\'s word, the board\'s presence)');
ok(await p.evalJs(`!document.querySelector('#hdr-group [data-hpop="people"]') && !document.querySelector('#hdr-group [data-hpop="phones"]')`), 'a browser: no people, no phones (the app never spoke)');
// Who is connected comes from /api/floor's `guests` (test:service holds the
// board's half). Here the page's drawing: the floor's poll still runs, and
// the fixture adds its guests to what each poll hands the header.
await p.evalJs(`window.__guests = [
  { op: 'op_dana', name: 'Dana Ruiz', state: 'connected', since: new Date(Date.now() - 600000).toISOString() },
  { op: 'op_lee', name: 'Lee Park', state: 'reconnecting', since: null } ];
  const f = window.orchHeader.floor; window.orchHeader.floor = (x) => f({ ...x, guests: window.__guests }); window.orchHeader.floor({});
  window.__opened = []; window.orchSharing.set({ on: true, tunnel: 'up', people: [
    { id: 'c1', op: 'op_dana', name: 'Dana Ruiz', where: ['Headquarters'], joined: 'Dana Ruiz' },
    { id: 'c2', op: 'op_lee', name: 'Lee Park', where: 'Headquarters', joined: 'Lee Park' },
    { id: 'c3', op: 'op_sam', name: 'Sam Lee', where: 'Workshop', joined: 'Sam Lee', disconnected_at: new Date(Date.now() - 3600000).toISOString() } ],
    phones: [{ id: 'p1', name: 'iPhone', last_seen_at: new Date().toISOString() }, { id: 'p2', name: 'iPad', last_seen_at: new Date(Date.now() - 7200000).toISOString() }] })`);
await until(p, `!!document.querySelector('#hdr-group [data-hpop="people"]') && !!document.querySelector('#hdr-group [data-hpop="phones"]')`, 'both icons appear');
const order2 = await p.evalJs(`JSON.stringify([...document.querySelectorAll('#hdr-group [data-hpop]')].map((b) => b.dataset.hpop))`);
ok(order2 === '["phones","people","buildings"]', 'phones, people, then the building rightmost', order2);
const pb = await p.evalJs(`(() => { const b = document.querySelector('[data-hpop="people"]'); return JSON.stringify([b.className, b.querySelector('.ib-badge')?.textContent ?? null, getComputedStyle(b).color]); })()`);
ok(/\bamber\b/.test(JSON.parse(pb)[0]) && JSON.parse(pb)[1] === '!', 'someone reconnecting: amber, with "!"', pb);
ok(/\bgreen\b/.test(await p.evalJs(`document.querySelector('[data-hpop="phones"]').className`)), 'a phone active now: green');
await p.press('#hdr-group [data-hpop="people"]');
await until(p, `document.querySelectorAll('#hdr-pop [data-person]').length === 3`, 'the people popout: a row each');
const ppl = await p.evalJs(`JSON.stringify([...document.querySelectorAll('#hdr-pop [data-person]')].map((r) => [r.querySelector('.hp-gl').textContent, r.querySelector('.hp-nm').textContent, r.querySelector('.hp-sub').textContent.replace(/\\d+:\\d+ [ap]m/, 'T'), [...r.querySelectorAll('.hp-btn')].map((b) => b.textContent)]))`);
ok(ppl === JSON.stringify([['✓', 'Dana Ruiz', 'Headquarters · since T', ['Disconnect', 'Revoke']], ['!', 'Lee Park', 'Headquarters · reconnecting', ['Disconnect', 'Revoke']], ['–', 'Sam Lee', 'Workshop · disconnected at T', ['Reconnect', 'Revoke']]]), 'connected, reconnecting and disconnected, each in a glyph and words, with its buttons', ppl);
await p.shot(`${shots}/header-people.png`, null, { scale: 1 });
await p.press('#hdr-pop [data-hp="disconnect"][data-id="c1"]');
await until(p, `window.__opened.length === 1`, 'Disconnect asks the app');
ok(await p.evalJs(`window.__opened[0]`) === '/?sharing_disconnect=c1', 'by its address', await p.evalJs(`window.__opened[0]`));
await p.press('#hdr-pop [data-hp="reconnect"][data-id="c3"]');
await until(p, `window.__opened.length === 2`, 'Reconnect asks the app');
await p.press('#hdr-pop [data-hp="revoke"][data-id="c2"]');
await until(p, `window.__opened.length === 3`, 'Revoke asks the app');
ok(JSON.stringify(await p.evalJs(`window.__opened.slice(1)`)) === JSON.stringify(['/?sharing_reconnect=c3', '/?sharing_remove=c2']), 'each by its own address', JSON.stringify(await p.evalJs(`window.__opened`)));
await p.press('#hdr-pop [data-hp="settings"]');
await until(p, `document.getElementById('hdr-pop').hidden && document.getElementById('settings-dlg').open`, 'in a browser, Invite and manage opens Settings, and the popout closes (the app is asked for ?settings=sharing instead)');
ok(await p.evalJs(`window.__opened.length === 3`), 'and asks no app for anything');
if (await p.evalJs(`document.getElementById('settings-dlg').open`)) { await p.key('Escape'); await until(p, `!document.getElementById('settings-dlg').open`, 'Settings closes'); }
await p.press('#hdr-group [data-hpop="phones"]');
await until(p, `!!document.querySelector('#hdr-pop h3') && /Phones/.test(document.querySelector('#hdr-pop h3').textContent)`, 'the phones popout');
const phn = await p.evalJs(`document.getElementById('hdr-pop').innerText.replace(/\\s+/g, ' ')`);
ok(phn.includes('iPhone Active now') && phn.includes('iPad Used 2 hours ago'), 'Active now, or when last used, in the desktop Settings\' words (0.17.13)', phn);

console.log('\nWalk away (0.17.12): the switch in the phones popout, the mark on the icon');
const sw = `document.querySelector('#hdr-pop [data-hp="walkaway"]')`;
const walkState = async () => JSON.parse(await p.evalJs(`JSON.stringify((() => { const s = ${sw}; const b = document.querySelector('[data-hpop="phones"]'); return { checked: s?.getAttribute('aria-checked') ?? null, disabled: s?.disabled ?? null, mark: !!b?.querySelector('.ib-walk'), title: b?.getAttribute('aria-label') ?? '', open: !document.getElementById('hdr-pop').hidden }; })())`));
const boardWalk = async () => p.evalJs(`fetch('./api/state').then((r) => r.json()).then((s) => s.push?.walk_away ?? null)`, { awaitPromise: true });
let w = await walkState();
ok(w.checked === 'false' && w.disabled === false && !w.mark && !/Walk away/.test(w.title), 'off by default: the switch reads off and can be pressed, and the icon has no mark', JSON.stringify(w));
ok(/Phone alerts, even at your desk\./.test(phn), 'the line under it says what changes', phn);
await p.press('#hdr-pop [data-hp="walkaway"]');
await until(p, `${sw}?.getAttribute('aria-checked') === 'true' && !!document.querySelector('[data-hpop="phones"] .ib-walk')`, 'a press turns it on, and the phone icon wears the mark');
w = await walkState();
ok(w.open && / · Walk away on$/.test(w.title), 'the popout stays open, and the icon\'s label says Walk away is on', JSON.stringify(w));
ok(await boardWalk() === true, 'the board has it (/api/state.push.walk_away), so it holds across a reload and a restart');
await p.shot(`${shots}/walkaway-pop.png`, null, { scale: 2 });
await p.key('Escape');
await p.evalJs(`window.orchSharing.set({ on: true, tunnel: 'up', people: [], phones: [{ id: 'p2', name: 'iPad', last_seen_at: new Date(Date.now() - 7200000).toISOString() }] })`);
await until(p, `!/\\bgreen\\b/.test(document.querySelector('[data-hpop="phones"]')?.className ?? 'green') && !!document.querySelector('[data-hpop="phones"] .ib-walk')`, 'only a grey phone paired: the mark stays');
await p.press('#hdr-group [data-hpop="phones"]');
await until(p, `!!${sw}`, 'the popout opens with only a grey phone');
ok((await walkState()).disabled === false, 'and the switch can still be pressed (costmo: disabled only when none paired)');
await p.key('Escape');
await p.evalJs(`window.orchSharing.set({ on: true, tunnel: 'retrying', people: [], phones: [{ id: 'p1', name: 'iPhone', last_seen_at: new Date().toISOString() }] }); window.__guests = []; window.orchHeader.floor({})`);
await until(p, `/\\bamber\\b/.test(document.querySelector('[data-hpop="phones"]')?.className ?? '')`, 'cut off from the service: phones amber');
const geo2 = JSON.parse(await p.evalJs(`(() => { const b = document.querySelector('[data-hpop="phones"]'); const r = (e) => e?.getBoundingClientRect(); const a = r(b.querySelector('.ib-badge')), m = r(b.querySelector('.ib-walk')); return JSON.stringify({ both: !!a && !!m, apart: !!a && !!m && (m.top >= a.bottom || a.top >= m.bottom || m.left >= a.right || a.left >= m.right) }); })()`));
ok(geo2.both && geo2.apart, 'cut off with Walk away on: the amber "!" and the mark both stand, apart', JSON.stringify(geo2));
await p.shot(`${shots}/walkaway-icon-amber.png`, '.topbar', { scale: 3 }).catch(() => p.shot(`${shots}/walkaway-icon-amber.png`, null, { scale: 2 }));
await p.press('#hdr-group [data-hpop="phones"]');
await until(p, `!!${sw}`, 'the popout opens while cut off');
w = await walkState();
ok(w.disabled === true && w.checked === 'true' && /Locked until the service is back\./.test(await p.evalJs(`document.getElementById('hdr-pop').innerText`)), 'cut off: the switch is disabled, keeps its value, and says why', JSON.stringify(w));
await p.key('Escape');
await p.evalJs(`window.orchSharing.set({ on: true, tunnel: 'up', people: [], phones: [{ id: 'p1', name: 'iPhone', last_seen_at: new Date().toISOString() }] })`);
await p.press('#hdr-group [data-hpop="phones"]');
await until(p, `${sw}?.disabled === false`, 'back in reach of the service: the switch can be pressed again');
await p.press('#hdr-pop [data-hp="walkaway"]');
await until(p, `${sw}?.getAttribute('aria-checked') === 'false' && !document.querySelector('[data-hpop="phones"] .ib-walk')`, 'a press turns it off, and the mark goes');
ok(await boardWalk() === false, 'and the board has it off');

// QA 0.17.12 F1: by keyboard, the switch keeps focus (it was replaced on
// each press, focus fell to BODY, and the next Space scrolled the page).
await p.evalJs(`window.__swEl = ${sw}; ${sw}.focus(); window.scrollTo(0, 0); 'ok'`);
await p.key(' ', { text: ' ' });
await until(p, `${sw}?.getAttribute('aria-checked') === 'true'`, 'Space on the focused switch turns it on');
await new Promise((r) => setTimeout(r, 3000)); // a poll or two redraws the popout
let kf = JSON.parse(await p.evalJs(`JSON.stringify({ same: ${sw} === window.__swEl, focused: document.activeElement === ${sw}, active: document.activeElement?.tagName })`));
ok(kf.same && kf.focused, 'and it is the same element, still focused, after the polls that follow', JSON.stringify(kf));
await p.key(' ', { text: ' ' });
await until(p, `${sw}?.getAttribute('aria-checked') === 'false'`, 'a second Space turns it off again');
kf = JSON.parse(await p.evalJs(`JSON.stringify({ focused: document.activeElement === ${sw}, scrollY: window.scrollY })`));
ok(kf.focused && kf.scrollY === 0, 'still focused, and the page did not scroll', JSON.stringify(kf));
ok(await boardWalk() === false, 'and the board has it off');

// QA 0.17.12 F2: a poll asked before the press and answered after it does
// not put the old value back. /api/state is held 1.8 s, and the press lands
// while one is in flight.
await p.evalJs(`window.__of = window.fetch; window.__inflight = 0; window.fetch = async (u, o) => { const st = String(u).includes('api/state'); if (st) window.__inflight++; try { const r = await window.__of(u, o); if (st) await new Promise((z) => setTimeout(z, 1800)); return r; } finally { if (st) window.__inflight--; } }; 'ok'`);
await until(p, `window.__inflight > 0`, 'the fixture: a slowed /api/state poll is in flight');
await p.evalJs(`window.__flips = []; window.__fl = setInterval(() => window.__flips.push(${sw}?.getAttribute('aria-checked') ?? 'none'), 100); 'ok'`);
await p.press('#hdr-pop [data-hp="walkaway"]');
await new Promise((r) => setTimeout(r, 6000));
const flips = JSON.parse(await p.evalJs(`clearInterval(window.__fl); window.fetch = window.__of; JSON.stringify(window.__flips)`));
const firstOn = flips.indexOf('true');
ok(firstOn >= 0 && flips.slice(firstOn).every((v) => v === 'true'), 'once on, the switch never reads off again over 6 s of slowed polls', flips.join(''));
ok(await boardWalk() === true, 'and the board has it on');
await p.press('#hdr-pop [data-hp="walkaway"]');
await until(p, `${sw}?.getAttribute('aria-checked') === 'false'`, 'the fixture: off again');
ok(await boardWalk() === false, 'the fixture: the board has it off again');
await p.key('Escape');
console.log('\n(back to the people and phones rows)');
await p.evalJs(`window.orchSharing.set({ on: true, tunnel: 'retrying', people: [], phones: [{ id: 'p1', name: 'iPhone', last_seen_at: new Date().toISOString() }] }); window.__guests = []; window.orchHeader.floor({})`);
await until(p, `/\\bamber\\b/.test(document.querySelector('[data-hpop="phones"]')?.className ?? '') && !/\\b(amber|green)\\b/.test(document.querySelector('[data-hpop="people"]')?.className ?? 'x')`, 'cut off from the service: phones amber; nobody connected: people grey');
ok(await p.evalJs(`document.querySelector('[data-hpop="phones"] .ib-badge')?.textContent === '!' && !document.querySelector('[data-hpop="people"] .ib-badge')`), 'phones carry "!", people no badge');
await p.evalJs(`window.orchSharing.set({ on: false, people: [], phones: [] })`);
await until(p, `!document.querySelector('[data-hpop="people"]') && !document.querySelector('[data-hpop="phones"]')`, 'sharing off and no phones: both icons go');
ok(true, 'both icons go when nothing applies');

console.log('\nⓘ: what the bar used to print');
ok(await p.evalJs(`!document.getElementById('version') && !document.getElementById('server-meta')`), 'the bar prints no version, port, database or clock');
await p.press('#about-btn');
await until(p, `!document.getElementById('hdr-pop').hidden && !!document.querySelector('#hdr-pop .hp-kv')`, 'ⓘ opens its panel');
const kv = JSON.parse(await p.evalJs(`JSON.stringify([...document.querySelectorAll('#hdr-pop .hp-kv dt')].map((d) => d.textContent))`));
ok(['Version', 'Port', 'Database', 'Up', 'Claim TTL', 'Sessions', 'Server time'].every((k) => kv.includes(k)), 'version, port, database, uptime, claim TTL, sessions and the server\'s time', JSON.stringify(kv));
await p.shot(`${shots}/header-about.png`, null, { scale: 1 });
await p.key('Escape');
await until(p, `document.getElementById('hdr-pop').hidden && document.activeElement?.id === 'about-btn'`, 'Escape closes it and gives focus back to ⓘ');

console.log(fails ? `\nFAIL · ${fails} of ${total} red` : `\nPASS · ${total} of ${total}`);
process.exit(fails ? 1 : 0);
