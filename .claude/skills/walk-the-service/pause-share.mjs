// The owner pauses sharing and shares again, on the two real apps and the service: what the guest's own floor, host
// and Settings make of it. Each part has its rows elsewhere, on stand-ins (core's test:service and check-buildings,
// the desktop's service.spec); only this joins them.   node pause-share.mjs <owner port> <guest port>
import { app, pane, tab, theirs, SHOTS } from './lib.mjs';
const [oport, gport] = process.argv.slice(2).map(Number);
let fails = 0;
const ok = (c, m, saw = '') => { console.log(`  ${c ? '✓' : '✗'} ${m}${c || !saw ? '' : `  (${saw})`}`); if (!c) fails++; };
const mine = (u) => /127\.0\.0\.1:\d+\/\?floor=/.test(u);
const ga = await app(gport);
const floor = await ga.find(mine); const owners = await (await app(oport)).find(mine);
await floor.setViewportSize({ width: 1300, height: 800 });
// An empty building opens on New Team, over the header's buttons.
if (await floor.locator('#dlg[open]').count()) await floor.keyboard.press('Escape');
const until = async (fn, ms) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return Math.round((Date.now() - t0) / 1000); if (Date.now() - t0 > ms) return null; await floor.waitForTimeout(1000); } };
// The header's boards popout, opened as a person does; its glyph is the state (app.js, guestBoardsPopHtml).
const board = async () => {
  if (!await floor.locator('#hdr-pop [data-guest-board]').count()) await floor.locator('#hdr-group [data-hpop="boards"]').click({ timeout: 5000 }).catch(() => {});
  return floor.evaluate(() => { const r = document.querySelector('#hdr-pop [data-guest-board]'); return r && { glyph: r.querySelector('.hp-gl').textContent, title: r.title.replace(/\s+/g, ' ') }; });
};
const shows = async (glyph) => (await board())?.glyph === glyph;
const guestLive = () => owners.evaluate(async () => (await (await fetch('./api/floor')).json()).hosts.some((h) => /~/.test(h.host_id ?? h.id ?? '') && h.live));
const guestSays = async () => (await settings.getByTestId('settings-service-guests').innerText()).replace(/\s+/g, ' ');

const o = await pane(oport); await tab(o, 'sharing');
const settings = await pane(gport); await tab(settings, 'sharing');
ok(await until(() => shows('✓'), 90000) !== null, 'before: the guest\'s header shows the owner\'s board as available', JSON.stringify(await board()));
ok(await until(guestLive, 120000) !== null, 'and the guest\'s host is live on the owner\'s board');

await o.getByTestId('settings-sharing-on').click();
let s = await until(() => shows('!'), 150000); let now = await board();
ok(s !== null, `the owner pauses: the board is marked "!" (${s} s)`, JSON.stringify(now));
ok(/paused sharing/.test(now?.title ?? ''), 'and its hover says the owner paused sharing', now?.title);
await floor.screenshot({ path: `${SHOTS}pause-share-1-paused.png` });
s = await until(async () => /paused/i.test(await guestSays()), 60000);
ok(s !== null, 'the guest\'s Settings says so too', await guestSays());
s = await until(async () => !await guestLive(), 120000);
ok(s !== null, `and the guest's host has left the owner's board (${s} s)`);

await o.getByTestId('settings-sharing-on').click();
s = await until(() => shows('✓'), 150000);
ok(s !== null, `the owner shares again: available (${s} s)`, JSON.stringify(await board()));
s = await until(guestLive, 120000);
ok(s !== null, `the guest's host is live on the owner's board again (${s} s more)`);
s = await until(async () => { const t = await guestSays(); return !/paused/i.test(t) && /\bOpen\b/.test(t); }, 60000);
ok(s !== null, 'and the guest\'s Settings agrees: nothing paused, Open is back', await guestSays());
await floor.screenshot({ path: `${SHOTS}pause-share-2-back.png` });

await settings.close(); await board();
// The window share.mjs opened goes first: the app closes it at this click, and a look too soon finds it instead of the new one.
for (const p of ga.pages().filter((p) => theirs(p.url()))) await p.close();
await floor.locator('#hdr-pop [data-guest-board][data-gb="open"]').first().click();
const win = await ga.find(theirs).catch(() => null);
ok(!!win, 'a click on the row opens the owner\'s floor in the guest\'s app');
if (win) {
  await win.setViewportSize({ width: 1300, height: 800 }); await win.locator('#open-settings').click({ timeout: 30000 });
  const own = await ga.find((u) => u.endsWith('/settings.html')).catch(() => null);
  ok(!!own && !ga.pages().some((p) => theirs(p.url()) && /[?&]settings=1/.test(p.url())), 'its ⚙ opens the guest app\'s own Settings, not the owner\'s', ga.pages().map((p) => p.url()).join(' '));
}
console.log(fails ? `FAIL ${fails}` : 'PASS');
process.exit(fails ? 1 : 0);
