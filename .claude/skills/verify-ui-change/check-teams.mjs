#!/usr/bin/env node
/**
 * The Teams view (0.18.4; costmo, 2026-12-10; site-designer's SPEC.md,
 * section A and Rule 0), on a mobile scratch board of its own seeded with
 * six teams in the default building (seed-teams.mjs), through its hop as
 * the relayed owner. run-check-teams.sh starts and stops the board.
 *
 *   check-teams.mjs <hop-url> <shots-dir>
 *
 * 1. The header switch's third segment, `team`: its tooltip, the bold-width
 *    trick (no segment moves when it is chosen), the address and title, and
 *    a reload that stays on it.
 * 2. Columns at 800, 1440 and 2560: 2, 3 and 6, edge to edge with 24 px
 *    sides, and every card drawn at the height the re-deal counts with.
 * 3. Folding by a press on the header (and Enter / Space): the card is its
 *    header, the cards below it in its column move up, and every card in
 *    every other column keeps its rect to the pixel.
 * 4. A drag: the card lifts, its column closes at once, a dashed gap of its
 *    height opens where it will land, and it lands there. Escape and a drop
 *    outside the columns put it back. Alt+arrows move a team.
 * 5. Kept on the board: a reload and a trip through the floor view draw the
 *    same columns and folds; a resize from 3 columns to 2 re-deals and saves.
 * 6. A desk's bell nudges in place ({channel, agent}); a bell that cannot
 *    ring says why in one notify line and sends nothing; a team's, a
 *    meeting's and the page's Nudge all send {channel}, {id} and {keys}.
 *    Rule 0: a Nudge all going from shown to hidden moves nothing.
 * 7. The +s open New team and Take a desk onto that floor; a desk's press
 *    lands on the floor view with that desk's panel; a meeting box opens
 *    `?meeting=<n>`.
 * 8. The tablet's Teams view (task 497, costmo's five): the nameplate is a
 *    box; each desk's state is the tablet's (Asleep, Idle, Needs you…) with
 *    its glyph; a meeting's members are drawn as their desks in its box;
 *    Start a meeting opens the floor's select desks; "+" is at the header's
 *    right edge, with no grip, and the header is what is dragged. The glass
 *    is the tablet's: green with marks typing while working, blank when
 *    idle (never the floor's commands), still under reduced motion.
 */
import { open, attach, targets } from './drive.mjs';

const hop = process.argv[2] ?? 'http://127.0.0.1:8985';
const shots = process.argv[3] ?? null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => {
  total++;
  console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`);
  if (!cond) fails++;
};
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const until = async (p, expr, what, ms = 12000) => {
  try { await p.waitFor(expr, { timeout: ms }); } catch { throw new Error(`waited ${ms} ms for ${what}`); }
};
const floorJson = async () => (await fetch(`${hop}/api/floor`)).json();
const J = (x) => JSON.stringify(x);

const f0 = await floorJson();
const hq = f0.buildings.find((b) => b.default)?.id ?? null;
const inHq = f0.channels.filter((c) => !c.archived && (c.building ?? hq) === hq).map((c) => c.channel);
const dueNow = (f) => f.channels.flatMap((c) => c.desks.filter((d) => d.nudge?.due).map((d) => d.agent)).sort();
ok(J(inHq.sort()) === J(['api-team', 'data', 'design-lab', 'ops', 'qa-team', 'web-team'])
  && J(dueNow(f0)) === J(['dan', 'designer', 'erin', 'kim', 'max'])
  && !!f0.channels.find((c) => c.channel === 'api-team')?.desks.find((d) => d.agent === 'carol')?.permission,
'the fixture: six teams in the default building, five agents due (one in a meeting), carol asking', `${J(inHq)} ${J(dueNow(f0))}`);

/** Every POST the page makes, recorded in the page (installed again after each load). */
const RECORD = `(() => { if (window.__posts) return 'kept'; window.__posts = []; const f0 = window.fetch; window.fetch = (u, o) => { if (o && o.method === 'POST') window.__posts.push({ u: String(u), b: o.body ?? null }); return f0(u, o); }; return 'ok'; })()`;
const posts = async (p, path) => JSON.parse(await p.evalJs(`JSON.stringify(window.__posts.filter((x) => x.u.endsWith(${J(path)})).map((x) => JSON.parse(x.b)))`));
const clearPosts = (p) => p.evalJs(`window.__posts.length = 0; 'ok'`);
/** The rects of what a selector finds, rounded to a hundredth, keyed by a data attribute or index. */
const rects = async (p, sel, key = null) => JSON.parse(await p.evalJs(`JSON.stringify(Object.fromEntries([...document.querySelectorAll(${J(sel)})].map((e, i) => {
  const r = e.getBoundingClientRect(); const k = ${key ? `e.closest('[${key}]')?.getAttribute(${J(key)}) + ':' + e.className.baseVal ?? e.className` : 'i'};
  return [${key ? 'k + "#" + i' : 'i'}, [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 100) / 100)];
})))`));
const layoutOnPage = (p) => p.evalJs(`JSON.stringify([...document.querySelectorAll('#teams .tm-col')].map((c) => [...c.querySelectorAll(':scope > .tm-card')].map((x) => x.dataset.tmTeam)))`).then(JSON.parse);
const foldedOnPage = (p) => p.evalJs(`JSON.stringify([...document.querySelectorAll('#teams .tm-card.folded')].map((x) => x.dataset.tmTeam).sort())`).then(JSON.parse);
const stored = async () => (await (await fetch(`${hop}/api/floor/teams-layout?building=${encodeURIComponent(hq ?? '')}`)).json()).layout;
const vis = (p, sel) => p.evalJs(`(() => { const e = document.querySelector(${J(sel)}); return e ? getComputedStyle(e).visibility : 'none'; })()`);

console.log('\nthe switch: board · floor · team');
const page = await open({ base: `${hop}/?floor=`, view: 'floor' });
await page.resize(1440, 900);
await page.evalJs(RECORD);
const chips0 = JSON.parse(await page.evalJs(`JSON.stringify([...document.querySelectorAll('#view-switch .chip')].map((b) => ({ v: b.dataset.view, t: b.title, w: Math.round(b.getBoundingClientRect().width * 100) / 100, x: Math.round(b.getBoundingClientRect().x * 100) / 100 })))`));
ok(J(chips0.map((c) => c.v)) === J(['board', 'floor', 'team']), 'the switch has a third segment, in the order board · floor · team', J(chips0.map((c) => c.v)));
ok(chips0[2]?.t === 'The teams — every team at a glance, one card each', 'its tooltip is the spec\'s', chips0[2]?.t);
await page.press('#view-switch .chip[data-view="team"]');
await until(page, `document.body.classList.contains('view-team') && document.querySelectorAll('#teams .tm-card').length === 6`, 'the Teams view to draw six cards');
const chips1 = JSON.parse(await page.evalJs(`JSON.stringify([...document.querySelectorAll('#view-switch .chip')].map((b) => ({ w: Math.round(b.getBoundingClientRect().width * 100) / 100, x: Math.round(b.getBoundingClientRect().x * 100) / 100, on: b.classList.contains('on') })))`));
ok(J(chips1.map((c) => [c.w, c.x])) === J(chips0.map((c) => [c.w, c.x])) && chips1[2].on, 'choosing it moves no segment: each keeps room for its word in bold', J({ before: chips0.map((c) => [c.w, c.x]), after: chips1.map((c) => [c.w, c.x]) }));
const where = JSON.parse(await page.evalJs(`JSON.stringify({ q: location.search, title: document.title, floor: !!document.getElementById('floor').offsetParent, panels: [...document.querySelectorAll('main > .panel')].filter((e) => e.offsetParent).length, stored: localStorage.getItem('orch.view') })`));
ok(/[?&]view=team\b/.test(where.q) && /^Teams · /.test(where.title) && where.stored === 'team', 'the address says view=team, the title starts "Teams", and the choice is remembered', J(where));
ok(!where.floor && where.panels === 0, 'the floor and the board\'s panels are not drawn under it', J(where));
await page.goto(`${hop}/${where.q}`);
await until(page, `document.querySelectorAll('#teams .tm-card').length === 6`, 'the Teams view after a reload');
ok(await page.evalJs(`document.body.classList.contains('view-team') && document.querySelector('#view-switch .chip.on')?.dataset.view === 'team'`), 'a reload stays on the Teams view');
await page.evalJs(RECORD);

console.log('\ncolumns');
// The height a card is drawn at, by the same numbers the re-deal counts with
// (teamHeight in teams.js): a re-deal that balanced other heights would put
// columns out of balance on the screen.
const heightsMatch = () => page.evalJs(`JSON.stringify([...document.querySelectorAll('#teams .tm-card')].map((c) => {
  const colW = c.parentElement.getBoundingClientRect().width;
  const inner = colW - 26;
  const across = Math.max(2, Math.floor(inner / 120));
  // A tile: its padding, the scene, 4, and the boxed nameplate (66; task 497).
  const tileH = (w) => 8 + (w - 8) * 74 / 160 + 4 + 66;
  const desks = c.querySelectorAll(':scope > .tm-body > .tm-grid > .tm-tile').length;
  // A meeting box holds its members as desks in the team's own grid (task 497).
  const meets = [...c.querySelectorAll('.tm-meet')].map((m) => m.querySelectorAll('.tm-tile').length);
  const meetH = (n) => 4 + 16 + 28 + (n ? 8 + Math.ceil(n / across) * tileH((inner - 20) / across) : 0);
  const items = (desks ? 1 : 0) + meets.length;
  const want = c.classList.contains('folded') ? 54 : 54 + (items ? Math.ceil(desks / across) * tileH(inner / across) + meets.reduce((h, n) => h + meetH(n), 0) + 8 * Math.max(0, items - 1) + 12 : 0);
  return [c.dataset.tmTeam, Math.round(c.getBoundingClientRect().height * 10) / 10, Math.round(want * 10) / 10];
}).filter(([, got, want]) => Math.abs(got - want) > 0.6))`).then(JSON.parse);
for (const [w, n] of [[800, 2], [1440, 3], [2560, 6]]) {
  await page.resize(w, 900);
  await until(page, `document.querySelectorAll('#teams .tm-col').length === ${n}`, `${n} columns at ${w}`);
  await sleep(300);
  const g = JSON.parse(await page.evalJs(`JSON.stringify((() => {
    const cols = [...document.querySelectorAll('#teams .tm-col')].map((c) => c.getBoundingClientRect());
    return { n: cols.length, w: cols.map((r) => Math.round(r.width * 100) / 100), left: cols[0].left, right: cols[cols.length - 1].right, win: document.documentElement.clientWidth };
  })())`));
  const want = Math.round(((g.win - 48) - (n - 1) * 14) / n * 100) / 100;
  ok(g.n === n && g.w.every((x) => Math.abs(x - want) < 0.02) && Math.abs(g.left - 24) < 0.5 && Math.abs(g.win - 24 - g.right) < 0.5,
    `${w} wide: ${n} columns of ${want}, from 24 px in to 24 px from the right edge`, J(g));
  const off = await heightsMatch();
  ok(off.length === 0, `${w} wide: every card is drawn at the height the re-deal counts it at`, J(off));
  if (shots) {
    await page.scheme('light');
    await sleep(200);
    await page.shot(`${shots}/teams-${w}-light.png`, null, { full: true });
    await page.scheme('dark');
    await sleep(200);
    await page.shot(`${shots}/teams-${w}-dark.png`, null, { full: true });
    await page.scheme(null);
  }
}
await page.resize(1440, 900);
await until(page, `document.querySelectorAll('#teams .tm-col').length === 3`, '3 columns again');
await sleep(500);
const L0 = await layoutOnPage(page);
ok(J(L0) === J((await stored())?.columns), 'what is drawn is what the board keeps for this operator and building', J({ page: L0, board: (await stored())?.columns }));

console.log('\nfolding');
// A column with a card below the first, and the first card open.
const colF = L0.findIndex((c) => c.length >= 2);
const F = L0[colF][0];
const below = L0[colF][1];
const before = await rects(page, '#teams .tm-card', 'data-tm-team');
const byTeam = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.split(':')[0], v]));
const b0 = byTeam(before);
// A viewport shot: a full-page capture widens the page for a moment, and at
// 1440 that crosses into four columns, which re-deals by his rule (1460 is four).
if (shots) await page.shot(`${shots}/teams-1440-before-fold.png`);
await clearPosts(page);
await page.press(`#teams .tm-card[data-tm-team="${F}"] .tm-name`);
await until(page, `document.querySelector('#teams .tm-card[data-tm-team="${F}"]').classList.contains('folded')`, `${F} to fold`);
await sleep(250);
const a0 = byTeam(await rects(page, '#teams .tm-card', 'data-tm-team'));
const others = L0.flatMap((c, i) => (i === colF ? [] : c));
ok(Math.round(a0[F][3]) === 54 && a0[F][1] === b0[F][1], `a press on ${F}'s header folds it to its header, 54 px, where it stood`, J({ before: b0[F], after: a0[F] }));
ok(others.every((t) => J(a0[t]) === J(b0[t])), `every card in every other column keeps its rect to the hundredth of a pixel (${others.length} cards)`, J(others.filter((t) => J(a0[t]) !== J(b0[t]))));
ok(Math.abs((b0[below][1] - a0[below][1]) - (b0[F][3] - 54)) < 0.02, `and ${below}, below it, moves up by what ${F} lost`, J({ before: b0[below], after: a0[below] }));
const saved = (await posts(page, '/api/floor/teams-layout')).at(-1);
ok(saved?.folded?.includes(F) && J(saved.columns) === J(L0) && saved.building === (hq ?? ''), 'the fold is saved at once, in this building, with nobody moved', J(saved));
// The header is the drag surface too (task 497): a plain press folds and moves nobody.
ok(J(await layoutOnPage(page)) === J(L0), 'a plain press on the header folds it and moves no team', J({ before: L0, after: await layoutOnPage(page) }));
ok((await stored())?.folded?.includes(F), 'and the board keeps it');
await page.evalJs(`document.querySelector('#teams .tm-card[data-tm-team="${F}"] .tm-head').focus(); 'ok'`);
await page.key('Enter', { text: '\r' });
await until(page, `!document.querySelector('#teams .tm-card[data-tm-team="${F}"]').classList.contains('folded')`, 'Enter to unfold');
await page.key(' ', { text: ' ' });
await until(page, `document.querySelector('#teams .tm-card[data-tm-team="${F}"]').classList.contains('folded')`, 'Space to fold');
ok(true, 'Enter and Space on the focused header unfold and fold it');
ok(await page.evalJs(`getComputedStyle(document.querySelector('#teams .tm-card[data-tm-team="${F}"] .tm-fold svg')).transform !== 'none'`), 'the folded chevron is turned');
// teams-1440-before-fold and teams-1440-folded are the pair (site-designer's
// D1): one session, one fold, nothing else. The 1440 shots above are from the
// first pass at that width; 2560's six columns and back re-deal, by his rule.
if (shots) await page.shot(`${shots}/teams-1440-folded.png`);

console.log('\ndragging a team');
const L1 = await layoutOnPage(page);
// From the column with two or more open cards, to between the first two cards of another.
const dragFrom = L1.findIndex((c, i) => i !== colF && c.length >= 1);
const X = L1[dragFrom][0];
const toCol = [0, 1, 2].find((i) => i !== dragFrom && L1[i].length >= 2) ?? [0, 1, 2].find((i) => i !== dragFrom);
const tgt = JSON.parse(await page.evalJs(`JSON.stringify((() => {
  const col = document.querySelectorAll('#teams .tm-col')[${toCol}];
  const cards = [...col.querySelectorAll(':scope > .tm-card')];
  const cr = col.getBoundingClientRect();
  const a = cards[0].getBoundingClientRect();
  return { x: cr.left + cr.width / 2, y: a.bottom + 7, n: cards.length };
})())`));
const xOld = byTeam(await rects(page, '#teams .tm-card', 'data-tm-team'));
const foldsBeforeDrag = await foldedOnPage(page);
const nextInFrom = L1[dragFrom][1] ?? null;
await clearPosts(page);
const during = await page.press(`#teams .tm-card[data-tm-team="${X}"] .tm-name`, tgt, {
  steps: 14,
  held: async () => {
    await sleep(250);
    const r = JSON.parse(await page.evalJs(`JSON.stringify((() => {
      const card = document.querySelector('#teams .tm-card[data-tm-team="${X}"]');
      const gap = document.querySelector('#teams .tm-gap');
      const col = gap?.closest('.tm-col');
      const cs = getComputedStyle(card);
      const gs = gap ? getComputedStyle(gap) : null;
      const next = ${J(nextInFrom)} ? document.querySelector('#teams .tm-card[data-tm-team=${J(nextInFrom ?? '')}]') : null;
      return {
        lifted: card.classList.contains('tm-lifted'), shadow: cs.boxShadow, opacity: cs.opacity, h: card.getBoundingClientRect().height, w: card.getBoundingClientRect().width,
        gapCol: col ? [...document.querySelectorAll('#teams .tm-col')].indexOf(col) : -1,
        gapIndex: col ? [...col.children].indexOf(gap) : -1, gapH: gap?.getBoundingClientRect().height ?? 0,
        gapBorder: gs ? [gs.borderTopStyle, gs.borderTopWidth, gs.borderRadius] : null,
        nextTop: next ? next.offsetTop : null, cursor: getComputedStyle(document.body).cursor,
      };
    })())`));
    if (shots) await page.shot(`${shots}/teams-mid-drag.png`, null, { full: true });
    return r;
  },
});
const D = during.during;
ok(D.lifted && /rgba?\(0, 0, 0, 0\.18\)/.test(D.shadow) && D.opacity === '0.92' && Math.round(D.h) === 54 && Math.abs(D.w - xOld[X][2]) < 0.5,
  'the card lifts: the shadow, 0.92, the same width, and an open card shows only its header', J(D));
// Chrome draws a 1.5 px border at a device pixel ratio of 1 as 1 px, and says
// so in the computed width; the stylesheet's 1.5 px is what a Retina screen gets.
ok(D.gapCol === toCol && D.gapIndex === 1 && Math.abs(D.gapH - xOld[X][3]) < 0.5 && D.gapBorder?.[0] === 'dashed' && ['1px', '1.5px'].includes(D.gapBorder?.[1]) && D.gapBorder?.[2] === '10px',
  'a dashed 1.5 px gap of the card\'s own height opens where it will land, between the two cards whose middles straddle the pointer', J(D));
ok(nextInFrom == null || D.nextTop === 0, 'the column it came from closes up at once', J({ next: nextInFrom, top: D.nextTop }));
ok(/grabbing/.test(D.cursor), 'the cursor is grabbing while it moves', D.cursor);
await sleep(300);
const L2 = await layoutOnPage(page);
ok(L2[toCol][1] === X && !L2[dragFrom].includes(X), `${X} lands where the gap was: column ${toCol + 1}, second`, J(L2));
// A drag from the header is a move, never a fold (task 497: the header is the drag surface).
// Its mutant (teams.js's clickGuard taken out) survives by design: after a
// drag the press and the release land on different elements (the card is
// lifted out of the flow), so Chrome sends the click to their common
// ancestor, #teams, never to the header. The guard is a second line.
ok(J(await foldedOnPage(page)) === J(foldsBeforeDrag), `the drag from ${X}'s header folded nothing`, J({ before: foldsBeforeDrag, after: await foldedOnPage(page) }));
const sv2 = (await posts(page, '/api/floor/teams-layout')).at(-1);
ok(J(sv2?.columns) === J(L2) && J((await stored())?.columns) === J(L2), 'the drop is saved at once, and the board keeps it', J({ sent: sv2?.columns, board: (await stored())?.columns }));
ok(await page.evalJs(`!document.querySelector('#teams .tm-gap') && !document.querySelector('.tm-lifted') && !document.body.classList.contains('tm-dragging')`), 'nothing of the drag is left on the page');

// Escape, mid-drag, puts it back.
const Y = L2[toCol][0];
const L2r = byTeam(await rects(page, '#teams .tm-card', 'data-tm-team'));
await clearPosts(page);
const esc = await page.press(`#teams .tm-card[data-tm-team="${Y}"] .tm-name`, { x: 40, y: L2r[Y][1] + 300 }, {
  steps: 8,
  held: async () => { await page.key('Escape'); await sleep(200); return page.evalJs(`JSON.stringify({ lifted: !!document.querySelector('.tm-lifted'), gap: !!document.querySelector('#teams .tm-gap') })`).then(JSON.parse); },
});
await sleep(300);
ok(!esc.during.lifted && !esc.during.gap && J(await layoutOnPage(page)) === J(L2), 'Escape mid-drag puts the team back where it was, at once', J(esc.during));
ok((await posts(page, '/api/floor/teams-layout')).length === 0, 'and saves nothing');
ok(J(byTeam(await rects(page, '#teams .tm-card', 'data-tm-team'))[Y]) === J(L2r[Y]), `${Y} stands on its own rect again`);
// A drop outside the columns puts it back.
await page.press(`#teams .tm-card[data-tm-team="${Y}"] .tm-name`, { x: 300, y: 4 }, { steps: 8 });
await sleep(300);
ok(J(await layoutOnPage(page)) === J(L2) && (await posts(page, '/api/floor/teams-layout')).length === 0, 'a drop outside the columns puts it back, and saves nothing');
// Alt+arrows, from the keyboard.
const Z = L2[toCol][1];
await page.evalJs(`document.querySelector('#teams .tm-card[data-tm-team="${Z}"] .tm-head').focus(); 'ok'`);
const alt = (key) => page.evalJs(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${J(key)}, altKey: true, bubbles: true, cancelable: true })); 'ok'`);
await alt('ArrowUp');
await sleep(250);
const L3 = await layoutOnPage(page);
ok(L3[toCol][0] === Z && L3[toCol][1] === Y, 'Alt+↑ moves the team one place up its column', J(L3));
ok(await page.evalJs(`document.activeElement?.closest('.tm-card')?.dataset.tmTeam === ${J(Z)} && document.activeElement.classList.contains('tm-head')`), 'and its header keeps the focus');
const side = toCol === 0 ? 'ArrowRight' : 'ArrowLeft';
await alt(side);
await sleep(250);
const L4 = await layoutOnPage(page);
const to4 = toCol === 0 ? 1 : toCol - 1;
ok(L4[to4][0] === Z && !L4[toCol].includes(Z), `Alt+${side === 'ArrowRight' ? '→' : '←'} moves it across a column, at the same place`, J(L4));
ok(J((await stored())?.columns) === J(L4), 'each move is saved');

console.log('\nkept on the board');
const keptFold = await foldedOnPage(page);
await page.goto(`${hop}/?floor=&view=team`);
await until(page, `document.querySelectorAll('#teams .tm-card').length === 6`, 'the Teams view after a reload');
await sleep(500);
await page.evalJs(RECORD);
ok(J(await layoutOnPage(page)) === J(L4) && J(await foldedOnPage(page)) === J(keptFold), 'a reload draws the same columns and the same fold', J({ got: await layoutOnPage(page), want: L4, folded: await foldedOnPage(page) }));
if (shots) await page.shot(`${shots}/teams-reload-after-reorder-fold.png`, null, { full: true });
await page.press('#view-switch .chip[data-view="floor"]');
await until(page, `document.body.classList.contains('view-floor')`, 'the floor view');
await page.press('#view-switch .chip[data-view="team"]');
await until(page, `document.body.classList.contains('view-team') && document.querySelectorAll('#teams .tm-card').length === 6`, 'back on the Teams view');
ok(J(await layoutOnPage(page)) === J(L4) && J(await foldedOnPage(page)) === J(keptFold), 'and so does a trip through the floor view');

console.log('\na save the board refuses is put back, said once, and not sent again');
// The board refuses a layout only for a guest's or a malformed one, which a
// page does not send; so the refusal is played at the page's own fetch. The
// first cut put back what was stored but drew the refused fold, and every
// draw after it saved it again: a POST and a notice each poll.
await page.evalJs(`(() => { const f1 = window.fetch; window.__f1 = f1; window.__refused = 0; window.fetch = (u, o) => { if (o && o.method === 'POST' && String(u).includes('/api/floor/teams-layout')) { window.__refused++; return Promise.resolve(new Response(JSON.stringify({ error: 'The board did not keep it (check).' }), { status: 409, headers: { 'content-type': 'application/json' } })); } return f1(u, o); }; return 1; })()`);
const foldedNow = await foldedOnPage(page);
const T = L4.flat().find((t) => !foldedNow.includes(t));
const storedBefore = await stored();
await page.press(`#teams .tm-card[data-tm-team="${T}"] .tm-fold`);
await until(page, `window.__refused >= 1`, 'the save to be sent');
await sleep(4500);
const after = JSON.parse(await page.evalJs(`JSON.stringify({ refused: window.__refused, folded: document.querySelector('#teams .tm-card[data-tm-team="${T}"]').classList.contains('folded'), said: document.getElementById('admin-state')?.textContent ?? '' })`));
ok(after.refused === 1 && !after.folded && /did not keep it \(check\)/.test(after.said) && J(await stored()) === J(storedBefore), 'the fold is put back on the page, the board\'s words are said, and nothing is sent again over two polls', J(after));
await page.evalJs(`(window.fetch = window.__f1, 1)`);
await page.press(`#teams .tm-card[data-tm-team="${T}"] .tm-fold`);
await until(page, `document.querySelector('#teams .tm-card[data-tm-team="${T}"]').classList.contains('folded')`, `${T} to fold`);
await sleep(600);
ok((await stored())?.folded?.includes(T), 'the operator\'s next act saves again', J(await stored()));
await page.press(`#teams .tm-card[data-tm-team="${T}"] .tm-fold`);
await until(page, `!document.querySelector('#teams .tm-card[data-tm-team="${T}"]').classList.contains('folded')`, `${T} to unfold`);
await sleep(600);

console.log('\nbells and Nudge all');
// A folded card draws no desks, and a press on one of them lands on whatever
// stands there instead (the first run's two reds were carol and gus inside a
// card the fold rows had left folded). Open every card for these rows; the
// folds are put back before the resize, whose row reads them.
const setFold = async (team, want) => {
  const sel = `#teams .tm-card[data-tm-team="${team}"]`;
  if (await page.evalJs(`document.querySelector('${sel}').classList.contains('folded')`) === want) return;
  await page.press(`${sel} .tm-fold`);
  await until(page, `document.querySelector('${sel}').classList.contains('folded') === ${want}`, `${team} to ${want ? 'fold' : 'unfold'}`);
  await sleep(250);
};
for (const t of keptFold) await setFold(t, false);
await clearPosts(page);
const deskSel = (a) => `#teams .tm-tile[data-tm-desk="${a}"]`;
// A press lands where the control is drawn, so a control below the fold is
// brought into view first (CLAUDE.md: a check that presses must see its control).
const seen = async (sel) => {
  const off = await page.evalJs(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return r.top < 0 || r.bottom > innerHeight; })()`);
  if (off) { await page.evalJs(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`); await sleep(150); }
};
const pressSeen = async (sel) => { await seen(sel); await page.press(sel); };
await seen(`${deskSel('kim')} .tm-bell`);
// The plate, the bell and the scene are read whole. The line under the
// plate is centred and its words change from due to just nudged, so its
// width does and its left edge moves by half the change (read at 0.19.7's
// release run: 39.75 to 66.84 px wide, nothing else moving). It is read by
// its centre, its top and its height, which are what a moving desk changes.
const kimTile = async () => ({
  whole: await rects(page, `${deskSel('kim')} .tm-plate, ${deskSel('kim')} .tm-bell, ${deskSel('kim')} svg.tm-scene`),
  line: Object.values(await rects(page, `${deskSel('kim')} .tm-state`)).map(([x, y, w, h]) => [Math.round((x + w / 2) * 10) / 10, y, h]),
});
const kimTile0 = await kimTile();
await pressSeen(`${deskSel('kim')} .tm-bell`);
await until(page, `window.__posts.some((x) => x.u.endsWith('/api/floor/nudge'))`, 'the bell\'s request');
// It rings once the board has answered, so read it then.
const ringing = await page.waitFor(`!!document.querySelector('${deskSel('kim')} .tm-bellArt.ringing')`, { timeout: 3000 }).then(() => true, () => false);
ok(J(await posts(page, '/api/floor/nudge')) === J([{ channel: 'design-lab', agent: 'kim' }]), 'a desk\'s bell nudges in place: {channel, agent}', J(await posts(page, '/api/floor/nudge')));
ok(ringing, 'and rings');
await until(page, `!window.floorTeams.payload().channels.find((c) => c.channel === 'design-lab').desks.find((d) => d.agent === 'kim').nudge.due`, 'kim to read not due');
await sleep(400);
{
  // Red about half the time on 0.19.4 and 0.19.5 (0.19.7, T1): printed with
  // both readings and the page's scroll, so a red says what moved.
  const kimTile1 = await kimTile();
  ok(J(kimTile1) === J(kimTile0), 'its desk moves nothing as it goes from due to just nudged', `before ${J(kimTile0)} after ${J(kimTile1)} scroll ${await page.evalJs('JSON.stringify([scrollY, document.querySelector("#teams")?.scrollTop ?? null])')}`);
}
const carol = (await floorJson()).channels.find((c) => c.channel === 'api-team').desks.find((d) => d.agent === 'carol');
await clearPosts(page);
await pressSeen(`${deskSel('carol')} .tm-bell`);
await sleep(400);
const said = await page.evalJs(`document.getElementById('admin-state').textContent`);
ok((await posts(page, '/api/floor/nudge')).length === 0 && said === carol.nudge.reason, 'a bell that cannot ring sends nothing, and says why in one notify line', J({ said, reason: carol.nudge.reason }));
ok(await page.evalJs(`getComputedStyle(document.querySelector('${deskSel('carol')} .bell')).opacity`) === '0.4', 'and is drawn at 0.4');
const marks = JSON.parse(await page.evalJs(`JSON.stringify([...document.querySelectorAll('#teams .tm-body > .tm-grid:not(.tm-meetGrid) > .tm-tile')].map((t) => [t.dataset.tmDesk, t.querySelector('.tm-mark').getAttribute('visibility')]))`));
ok(marks.every(([a, v]) => v === (a === 'carol' ? 'visible' : 'hidden')), 'the "!" stands on the desk that needs you alone, and every other desk has its place kept', J(marks));

// A team's Nudge all: {channel}; Rule 0 as it goes.
const headSel = (t) => `#teams .tm-card[data-tm-team="${t}"] .tm-head > *`;
// The counts are one run of words after the name (site-designer's D2): what
// they say changes their width, so they are held by where they start, and the
// flex space after them takes up the difference. Everything else is exact.
const headAt = (t) => page.evalJs(`JSON.stringify([...document.querySelectorAll('#teams .tm-card[data-tm-team="${t}"] .tm-head > *')].map((e) => {
  const r = e.getBoundingClientRect(); const R = (v) => Math.round(v * 100) / 100;
  const words = e.classList.contains('tm-titles'), space = e.classList.contains('tm-flex');
  return [e.className.baseVal ?? e.className, space ? null : R(r.x), R(r.y), words || space ? null : R(r.width), R(r.height)];
}))`).then(JSON.parse);
const counts = (t) => page.evalJs(`JSON.stringify((() => { const h = document.querySelector('#teams .tm-card[data-tm-team="${t}"] .tm-head'); const n = h.querySelector('.tm-name').getBoundingClientRect(), c = h.querySelector('.tm-counts'); return { text: c.textContent, gap: Math.round((c.getBoundingClientRect().left - n.right) * 100) / 100 }; })())`).then(JSON.parse);
const c0 = await counts('api-team');
ok(c0.text === '1 need you · 2 due' && c0.gap >= 0 && c0.gap <= 8, 'a team\'s counts are one run straight after its name: "1 need you · 2 due"', J(c0));
const head0 = await headAt('api-team');
ok(await vis(page, '#teams .tm-card[data-tm-team="api-team"] .tm-all') === 'visible' && await page.evalJs(`document.querySelector('#teams .tm-card[data-tm-team="api-team"] .tm-all').dataset.n`) === '2', 'a team with two due shows its Nudge all (2)');
await clearPosts(page);
await page.press('#teams .tm-card[data-tm-team="api-team"] .tm-all');
await until(page, `window.__posts.some((x) => x.u.endsWith('/api/floor/nudge'))`, 'the team\'s Nudge all');
ok(J(await posts(page, '/api/floor/nudge')) === J([{ channel: 'api-team' }]), 'a team\'s Nudge all is one call: {channel}', J(await posts(page, '/api/floor/nudge')));
await until(page, `getComputedStyle(document.querySelector('#teams .tm-card[data-tm-team="api-team"] .tm-all')).visibility === 'hidden'`, 'the team\'s Nudge all to hide');
await sleep(300);
const c1 = await counts('api-team');
ok(c1.text === '1 need you' && c1.gap === c0.gap, 'with nothing due the run reads "1 need you", starting where it did', J({ c0, c1 }));
ok(J(await headAt('api-team')) === J(head0), 'Rule 0: its header\'s controls keep their rects with the Nudge all shown and hidden, the counts and the space after them aside', J({ before: head0, after: await headAt('api-team') }));

// A meeting's Nudge all: {id}.
const meetSel = '#teams .tm-meet[data-tm-meet="1"]';
const m0 = await rects(page, `${meetSel} .tm-meetHead > *, ${meetSel} .tm-meetGrid`);
ok(await vis(page, `${meetSel} .tm-all`) === 'visible', 'a meeting with someone due shows its own Nudge all');
await clearPosts(page);
await page.press(`${meetSel} .tm-all`);
await until(page, `window.__posts.some((x) => x.u.endsWith('/api/floor/nudge'))`, 'the meeting\'s Nudge all');
ok(J(await posts(page, '/api/floor/nudge')) === J([{ id: 1 }]), 'a meeting\'s Nudge all is {id}', J(await posts(page, '/api/floor/nudge')));
ok(await targets().then((t) => !t.some((u) => /[?&]meeting=1\b/.test(u))), 'and opens no room: the press was the button\'s');
await until(page, `getComputedStyle(document.querySelector('${meetSel} .tm-all')).visibility === 'hidden'`, 'the meeting\'s Nudge all to hide');
await sleep(300);
ok(J(await rects(page, `${meetSel} .tm-meetHead > *, ${meetSel} .tm-meetGrid`)) === J(m0), 'Rule 0: the meeting box moves nothing as it hides');

// A meeting is called "In a meeting", as on the tablet, with or without a
// lead (costmo, 2026-12-11: "'In a meeting' is sufficient label"; task 497
// supersedes D3's "<Lead>'s meeting"): its members are drawn in the box.
const nameOf = () => page.evalJs(`document.querySelector('${meetSel} .tm-meetName').textContent`);
const allNames = JSON.parse(await page.evalJs(`JSON.stringify([...document.querySelectorAll('#teams .tm-card[data-tm-team="web-team"] .tm-meetName')].map((e) => e.textContent))`));
ok(allNames.length === 2 && allNames.every((t) => t === 'In a meeting'), 'each meeting box reads "In a meeting", no names', J(allNames));
const mt = (await floorJson()).meetings.find((m) => String(m.id) === '1');
const leadAgent = (mt?.members ?? []).find((x) => !x.absent)?.agent;
const lr = await (await fetch(`${hop}/api/floor/meeting/lead`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: J({ id: 1, agent: leadAgent }) })).json();
await until(page, `window.floorTeams.payload().meetings.find((m) => String(m.id) === '1')?.lead`, 'the lead on the payload');
await sleep(400);
ok(lr.lead?.persona && await nameOf() === 'In a meeting', 'and with a lead it still reads "In a meeting"', J({ lead: lr.lead, got: await nameOf() }));
await fetch(`${hop}/api/floor/meeting/lead`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: J({ id: 1, agent: null }) });

// The page's: {keys} of what is still due.
const fNow = await floorJson();
const keys = (fNow.needs ?? []).filter((n) => n.type === 'nudge' && n.due === true && inHq.includes(n.channel)).map((n) => n.key);
const top0 = await rects(page, '#teams .tm-top > .tm-all, #teams .tm-top > .tm-new');
ok(keys.length >= 1 && await page.evalJs(`document.querySelector('#teams .tm-top .tm-all').dataset.n`) === String(keys.length), `the page's Nudge all counts what is still due on these teams (${keys.length})`, J(keys));
await clearPosts(page);
await page.press('#teams .tm-top .tm-all');
await until(page, `window.__posts.some((x) => x.u.endsWith('/api/floor/nudge'))`, 'the page\'s Nudge all');
ok(J(await posts(page, '/api/floor/nudge')) === J([{ keys }]), 'the page\'s Nudge all is {keys}, the due rows of Needs you', J(await posts(page, '/api/floor/nudge')));
await until(page, `getComputedStyle(document.querySelector('#teams .tm-top .tm-all')).visibility === 'hidden'`, 'the page\'s Nudge all to hide', 15000);
ok(J(await rects(page, '#teams .tm-top > .tm-all, #teams .tm-top > .tm-new')) === J(top0), 'Rule 0: the + stays where it stood when the Nudge all hides');
// Who needs you is read off the board: carol's permission, and the desk in the
// meeting that is asking (a meeting's members count on their team, A7).
const asking = (fNow.needs ?? []).filter((n) => n.type !== 'nudge' && inHq.includes(n.channel)).length;
const wantLine = `6 teams · ${asking === 1 ? '1 needs you' : `${asking} need you`} · 0 need a nudge`;
ok(asking >= 1 && await page.evalJs(`document.querySelector('#teams .tm-count').textContent`) === wantLine, 'the count line, in the tablet\'s words', J({ got: await page.evalJs(`document.querySelector('#teams .tm-count').textContent`), want: wantLine }));
// No grip (task 497): the tablet's "+" stands at the header's right edge,
// Start a meeting before it, Nudge all before that; the header is dragged.
const order = JSON.parse(await page.evalJs(`JSON.stringify((() => {
  const h = document.querySelector('#teams .tm-card[data-tm-team="qa-team"] .tm-head');
  const kids = [...h.children].map((e) => e.className);
  const add = h.querySelector('.tm-add').getBoundingClientRect(), hr = h.getBoundingClientRect(), card = h.closest('.tm-card').getBoundingClientRect();
  const circ = [...h.querySelectorAll('button.tm-circle')].map((b) => { const cs = getComputedStyle(b); const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), cs.borderTopWidth, cs.borderTopStyle, parseFloat(cs.borderTopLeftRadius) >= r.width / 2 - 0.5]; });
  return { kids, grip: !!document.querySelector('#teams .tm-grip'), addRight: Math.round((card.right - 13 - add.right) * 100) / 100, headRight: Math.round((hr.right - add.right) * 100) / 100, circ, cursor: getComputedStyle(h).cursor };
})())`));
ok(!order.grip && J(order.kids.slice(-3).map((k) => k.split(' ').find((x) => ['tm-all', 'tm-meetStart', 'tm-add'].includes(x)))) === J(['tm-all', 'tm-meetStart', 'tm-add']) && Math.abs(order.headRight) < 0.5,
  'the header ends Nudge all, Start a meeting, "+", the "+" at its right edge, and there is no grip', J(order));
ok(order.circ.length === 2 && order.circ.every(([w, h, bw, bs, round]) => w === 32 && h === 32 && bw === '1px' && bs === 'solid' && round), 'Start a meeting and "+" are outlined circles, 32 across (the tablet\'s header buttons)', J(order.circ));
ok(order.cursor === 'grab', 'and the header itself shows it can be dragged', order.cursor);
// The tablet's "where" line under the name: "<building> · <computer>".
const whereLine = await page.evalJs(`document.querySelector('#teams .tm-card[data-tm-team="qa-team"] .tm-where').textContent`);
const qaHost = (await floorJson()).channels.find((c) => c.channel === 'qa-team').desks[0]?.hosted?.host;
const hqName = (await floorJson()).buildings.find((b) => b.default)?.name;
ok(!!qaHost && whereLine === (hqName === qaHost ? qaHost : `${hqName} · ${qaHost}`), 'under each team\'s name, the tablet\'s "<building> · <computer>"', J({ whereLine, hqName, qaHost }));

console.log('\nthe +s, a desk, a meeting');
await page.press('#teams .tm-top .tm-new');
await until(page, `document.getElementById('dlg').open && document.getElementById('dlg').classList.contains('dlg-team')`, 'New team');
ok(true, 'the + at the top opens New team');
await page.key('Escape');
await page.key('Escape');
await until(page, `!document.getElementById('dlg').open`, 'New team to close');
await page.press('#teams .tm-card[data-tm-team="qa-team"] .tm-add');
await until(page, `document.getElementById('dlg').open && !!document.getElementById('desk-channel')`, 'Take a desk');
ok(await page.evalJs(`document.getElementById('desk-channel').value`) === 'qa-team', 'a team\'s + opens Take a desk onto that floor', await page.evalJs(`document.getElementById('desk-channel').value`));
await page.key('Escape');
await until(page, `!document.getElementById('dlg').open`, 'Take a desk to close');
ok(await page.evalJs(`document.body.classList.contains('view-team')`), 'and the page is still on the Teams view');
await pressSeen(`${meetSel} .tm-tile .tm-plate`);
const room = await attach((u) => /[?&]meeting=1\b/.test(u));
ok(!!room, 'a press on a meeting box, on one of its desks, opens its room, ?meeting=1');
await room.close();
await sleep(500);
await pressSeen(`${deskSel('gus')} .tm-plate`);
await until(page, `document.body.classList.contains('view-floor') && document.getElementById('floor-panel')?.dataset.agent === 'gus'`, 'the floor with gus\'s panel');
// A floor desk still holding focus when Teams opens another (walk184 t5:
// Eve kept the floor's focus ring beside Dan's panel). How the walk's focus
// stayed there is not known: a press on a Teams tile takes focus itself, and
// a row through that press passed with the fix taken out. So the row holds
// the bridge's own promise: focus on dan, open erin as a Teams press does.
await page.evalJs(`(document.querySelector('#floor-rooms .desk[data-agent="dan"]').focus(), 1)`);
await page.evalJs(`(window.floorTeams.openDesk('api-team', 'erin'), 1)`);
await until(page, `document.getElementById('floor-panel')?.dataset.agent === 'erin'`, 'erin\'s panel');
await sleep(400);
const ringed = await page.evalJs(`(() => { const a = document.activeElement; return a?.closest?.('#floor-rooms .desk') ? a.dataset.agent : null; })()`);
ok(ringed === null || ringed === 'erin', 'a desk opened as Teams opens one leaves no other desk with the focus ring', String(ringed));
ok(/[?&]floor=api-team\b/.test(await page.evalJs('location.search')), 'a press on a desk lands on the floor view, on that floor, with that desk\'s panel open', await page.evalJs('location.search'));

console.log('\nthe tablet\'s Teams view (task 497)');
await page.press('#view-switch .chip[data-view="team"]');
await until(page, `document.body.classList.contains('view-team') && document.querySelectorAll('#teams .tm-card').length === 6`, 'the Teams view');
// hank's Claude Code ends by itself (the stand-in's DIE): the host is live and
// nothing runs, which the tablet calls Asleep.
await fetch(`${hop}/api/floor/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: J({ channel: 'ops', agent: 'hank', text: 'DIE' }) });
for (let i = 0; i < 60; i++) {
  const h = (await floorJson()).channels.find((c) => c.channel === 'ops')?.desks.find((d) => d.agent === 'hank');
  if (h?.hosted?.live && h.hosted.window_open === false && !h.working) break;
  await sleep(250);
}
await sleep(2500);
// The tablet's readState, written again here from readBoard.ts, not read from the page.
const ipad = (d) => {
  const h = d.hosted ?? {};
  if (h.live !== true) return 'Offline';
  if (typeof d.permission?.request_id === 'string') return d.permission.answerable === false ? 'quiet' : 'Needs you';
  const s = d.session ?? {};
  if (s.awaiting_kind === 'error' && s.awaiting_code !== 'agent_exited') return s.awaiting_code === 'api_error' ? (d.mine !== false ? 'Needs you' : 'Idle') : 'Error';
  if (d.working === true) return 'Working';
  if (h.window_open !== true) return 'Asleep';
  return d.waiting ? 'Waiting' : 'Idle';
};
const fT = await floorJson();
const wantWord = new Map(fT.channels.flatMap((c) => c.desks.map((d) => [`${c.channel}/${d.agent}`, ipad(d)])));
const tiles = JSON.parse(await page.evalJs(`JSON.stringify([...document.querySelectorAll('#teams .tm-tile')].map((t) => ({ k: t.dataset.tmChannel + '/' + t.dataset.tmDesk, w: t.querySelector('.tm-sWord').textContent, svg: !!t.querySelector('.tm-sIcon svg'), chip: t.querySelector('.tm-state').classList.contains('tm-chip') })))`));
const wrong = tiles.filter((t) => t.w !== wantWord.get(t.k));
ok(tiles.length > 10 && wrong.length === 0, `every desk's state is the tablet's word for it (${tiles.length} desks)`, J(wrong));
const saidWords = new Set(tiles.map((t) => t.w));
ok(['Asleep', 'Idle', 'Needs you'].every((w) => saidWords.has(w)) && !saidWords.has('Ready'), 'the fixture shows Asleep, Idle and Needs you, and no desk says "Ready"', J([...saidWords]));
ok(tiles.every((t) => t.svg), 'each state is a glyph and a word, never the word alone (the asking chip with its bell)', J(tiles.filter((t) => !t.svg)));
const hank = JSON.parse(await page.evalJs(`JSON.stringify((() => {
  const t = document.querySelector('#teams .tm-tile[data-tm-desk="hank"]');
  const idle = [...document.querySelectorAll('#teams .tm-tile')].find((x) => x.querySelector('.tm-sWord').textContent === 'Idle');
  return {
    moon: t.querySelector('.tm-sIcon svg path')?.getAttribute('d'),
    fade: getComputedStyle(t.querySelector('svg.tm-scene .person')).opacity,
    nameInk: getComputedStyle(t.querySelector('.tm-plate')).color, muted: getComputedStyle(document.querySelector('#teams .tm-count')).color,
    idleFill: idle ? getComputedStyle(idle.querySelector('.tm-sIcon circle')).fill : null,
    idleInk: idle ? getComputedStyle(idle.querySelector('.tm-state')).color : null, hankInk: getComputedStyle(t.querySelector('.tm-state')).color,
    // Its own colours: not drawn as the floor's away (grey, its hair hidden), its shirt on its body.
    own: !t.querySelector('svg.tm-scene .desk.away') && getComputedStyle(t.querySelector('svg.tm-scene .person .body')).fill === getComputedStyle(t.querySelector('svg.tm-scene .person')).getPropertyValue('--shirt').trim().replace(/^#(..)(..)(..)$/, (m, r, g, b) => 'rgb(' + [r, g, b].map((x) => parseInt(x, 16)).join(', ') + ')'),
  };
})())`));
ok(hank.moon === 'M12 8.7A5.6 5.6 0 0 1 5.3 2 5.6 5.6 0 1 0 12 8.7Z' && hank.idleFill === 'none', 'Asleep is the tablet\'s crescent, Idle a ring', J(hank));
ok(hank.fade === '0.45' && hank.own && hank.nameInk === hank.muted, 'an asleep desk\'s figure fades to 0.45 in its own colours, and its name goes muted', J(hank));
// The nameplate is a box (item 1): bordered, rounded, the name and its state centred in it, and a row of plates ends level.
const plates = JSON.parse(await page.evalJs(`JSON.stringify([...document.querySelectorAll('#teams .tm-card:not(.folded) .tm-tile')].map((t) => {
  const box = t.querySelector('.tm-nameplate'); if (!box) return { k: t.dataset.tmDesk, box: false };
  const cs = getComputedStyle(box), b = box.getBoundingClientRect(), n = t.querySelector('.tm-plate').getBoundingClientRect(), st = t.querySelector('.tm-state').getBoundingClientRect();
  const R = (v) => Math.round(v * 100) / 100;
  return { k: t.dataset.tmDesk, box: true, bw: cs.borderTopWidth, bs: cs.borderTopStyle, r: cs.borderTopLeftRadius, align: getComputedStyle(t.querySelector('.tm-plate')).textAlign,
    inside: n.top >= b.top && st.bottom <= b.bottom && st.top >= n.bottom - 0.5, centre: R(Math.abs((st.left + st.right) / 2 - (b.left + b.right) / 2)), bottom: R(b.bottom), top: R(t.getBoundingClientRect().top) };
}))`));
ok(plates.length && plates.every((p) => p.box && p.bw === '1px' && p.bs === 'solid' && p.r === '10px' && p.align === 'center' && p.inside && p.centre < 1), 'each nameplate is a bordered, rounded box, its name centred over its state, both inside it', J(plates.filter((p) => !(p.box && p.bw === '1px' && p.r === '10px' && p.inside && p.centre < 1))));
const rows = new Map();
for (const p of plates) rows.set(p.top, [...(rows.get(p.top) ?? []), p.bottom]);
ok([...rows.values()].every((b) => b.every((x) => x === b[0])), 'and every plate in a row ends level', J([...rows.entries()]));
// A meeting's members are drawn as their desks, in its box, at the top of the team (item 3).
const mtg = fT.meetings.find((m) => String(m.id) === '1');
const present = (mtg?.members ?? []).filter((m) => !m.absent).map((m) => m.agent).sort();
const inBox = JSON.parse(await page.evalJs(`JSON.stringify((() => {
  const box = document.querySelector('${meetSel}');
  const card = box.closest('.tm-card');
  const own = card.querySelector(':scope > .tm-body > .tm-grid');
  const tiles = [...box.querySelectorAll('.tm-tile')];
  return {
    agents: tiles.map((t) => t.dataset.tmDesk).sort(),
    whole: tiles.every((t) => t.querySelector('svg.tm-scene .person') && t.querySelector('svg.tm-scene .monitor') && t.querySelector('svg.tm-scene .bell') && t.querySelector('.tm-nameplate .tm-sWord')),
    focusable: tiles.filter((t) => t.tabIndex >= 0 || t.querySelector('button')).length,
    alsoAtDesk: tiles.filter((t) => own && own.querySelector('.tm-tile[data-tm-desk="' + t.dataset.tmDesk + '"]')).length,
    // At the top of the card: the meetings come first in its body, and stand above its own desks when it has any.
    // (web-team's desks are all in meetings, so its own grid is not drawn and the order alone is what can be read.)
    above: !!own && !!(box.parentElement.compareDocumentPosition(own) & Node.DOCUMENT_POSITION_FOLLOWING) && (own.style.display === 'none' || box.getBoundingClientRect().bottom <= own.getBoundingClientRect().top),
    head: [...box.querySelector('.tm-meetHead').children].map((e) => e.textContent.trim()).filter(Boolean),
    open: getComputedStyle(box.querySelector('.tm-meetOpen')).color, accent: getComputedStyle(document.querySelector('#teams .tm-new')).color,
    edge: [getComputedStyle(box).borderTopWidth, getComputedStyle(box).borderTopLeftRadius],
  };
})())`));
ok(present.length >= 2 && J(inBox.agents) === J(present) && inBox.whole, 'every member present is drawn in the meeting\'s box as its desk: figure, monitor, bell and nameplate', J({ present, inBox }));
ok(inBox.alsoAtDesk === 0 && inBox.above, 'and nowhere else on the team, with the box above the team\'s own desks', J(inBox));
ok(inBox.focusable === 0 && J(inBox.head.slice(0, 2)) === J(['In a meeting', 'Open ›']) && inBox.open === inBox.accent && J(inBox.edge) === J(['2px', '14px']), 'the box is what is pressed: its desks take no focus; it reads "In a meeting" and "Open ›" in the accent, in a 2 px box rounded 14', J(inBox));
// The glass is the tablet's (costmo, 2026-12-11): green with marks that type
// themselves while the agent works, never the floor's commands; off when idle,
// even with commands just run. oli runs a short turn (a tool, so commands)
// and is idle again; ned's turn runs on through the rows.
const sayTo = (ch, a, text) => fetch(`${hop}/api/floor/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: J({ channel: ch, agent: a, text }) });
await sayTo('data', 'oli', 'SLOW 1500');
for (let i = 0; i < 60; i++) { const o = (await floorJson()).channels.find((c) => c.channel === 'data')?.desks.find((d) => d.agent === 'oli'); if (o?.commands?.length && !o.working) break; await sleep(250); }
await sayTo('data', 'ned', 'SLOW 90000');
await until(page, `document.querySelector('#teams .tm-tile[data-tm-desk="ned"] .tm-sWord')?.textContent === 'Working' && document.querySelector('#teams .tm-tile[data-tm-desk="oli"] .tm-sWord')?.textContent === 'Idle'`, 'ned working and oli idle on the Teams view', 20000);
// The light scheme's colours are the ones named below; a headless Chrome otherwise takes the machine's.
await page.scheme('light');
await sleep(400);
const glassOf = (a) => `(() => { const t = document.querySelector('#teams .tm-tile[data-tm-desk="${a}"]'); const sc = t.querySelector('svg.tm-scene'); const person = sc.querySelector('.person').getBoundingClientRect();
  return { fill: getComputedStyle(sc.querySelector('.glass .screen')).fill, marks: [...sc.querySelectorAll('.glass .tm-typing rect')].map((r) => Number(r.getAttribute('width'))),
    markFill: sc.querySelector('.glass .tm-typing rect') ? getComputedStyle(sc.querySelector('.glass .tm-typing rect')).fill : null,
    text: [...sc.querySelectorAll('.glass text')].length, person: [Math.round(person.width * 100) / 100, Math.round(person.height * 100) / 100] }; })()`;
const glassNow = async (a) => JSON.parse(await page.evalJs(`JSON.stringify(${glassOf(a)})`));
const oliCmds = (await floorJson()).channels.find((c) => c.channel === 'data')?.desks.find((d) => d.agent === 'oli')?.commands ?? [];
const ned1 = await glassNow('ned');
await sleep(500);
const ned2 = await glassNow('ned');
const oli = await glassNow('oli');
const maxG = await glassNow('max');
await page.scheme('dark');
await sleep(300);
const nedDark = await glassNow('ned');
const oliDark = await glassNow('oli');
await page.scheme(null);
const rgb = (hex) => 'rgb(' + [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ') + ')';
ok(ned1.fill === rgb('#0B8F5A') && ned1.markFill === 'rgb(255, 255, 255)' && ned1.marks.length === 4 && ned1.text === 0, 'a working desk\'s glass is the tablet\'s green, with its marks and no words', J(ned1));
ok(J(ned1.marks) !== J(ned2.marks) && ned2.marks.some((w) => w > 0), 'and the marks type on, half a second apart', J({ ned1: ned1.marks, ned2: ned2.marks }));
ok(oliCmds.length > 0 && oli.fill === rgb('#E4E8ED') && oli.marks.length === 0 && oli.text === 0, 'an idle desk with commands just run has a blank glass, and no Teams glass holds a text row the floor\'s typewriter could type its commands on', J({ oli, oliCmds }));
ok(nedDark.fill === rgb('#2FA872') && oliDark.fill === rgb('#262A31'), 'in the dark theme, the tablet\'s dark green and dark off', J({ ned: nedDark.fill, oli: oliDark.fill }));
ok(J(oli.person) === J(maxG.person) && J(ned1.person) === J(maxG.person), 'and its figure is drawn the size of every other desk\'s (costmo\'s smaller Sales lead)', J({ oli: oli.person, ned: ned1.person, max: maxG.person }));
await page.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
await sleep(300);
const still1 = await glassNow('ned');
await sleep(500);
const still2 = await glassNow('ned');
await page.cmd('Emulation.setEmulatedMedia', { features: [] });
ok(J(still1.marks) === J([21, 30, 13, 0]) && J(still2.marks) === J(still1.marks), 'under reduced motion, the first three marks, still', J({ still1: still1.marks, still2: still2.marks }));
if (shots) {
  await page.resize(1238, 900);
  await sleep(600);
  await page.scheme('dark');
  await sleep(300);
  await page.shot(`${shots}/teams-1238-dark.png`);
  await page.scheme('light');
  await sleep(300);
  await page.shot(`${shots}/teams-1238-light.png`);
  await page.scheme(null);
  await page.resize(1440, 900);
  await until(page, `document.querySelectorAll('#teams .tm-col').length === 3`, '3 columns again');
  await sleep(400);
}
// Start a meeting (item 4): the floor's own way, on that team's floor, select desks on.
await pressSeen('#teams .tm-card[data-tm-team="qa-team"] .tm-meetStart');
await until(page, `document.body.classList.contains('view-floor') && document.querySelector('#floor-rooms svg.room.selecting[data-channel="qa-team"]')`, 'qa-team selecting on the floor');
ok(/[?&]floor=qa-team\b/.test(await page.evalJs('location.search')) && await page.evalJs(`document.querySelectorAll('#floor-rooms svg.room.selecting').length === 1`), 'Start a meeting opens the floor on that team, select desks on: the floor\'s own start-a-meeting', await page.evalJs('location.search'));
await page.press('#floor-rooms svg.room.selecting[data-channel="qa-team"] .roomSel');
await until(page, `!document.querySelector('#floor-rooms svg.room.selecting')`, 'done selecting');

console.log('\na resize from 3 columns to 2');
await page.press('#view-switch .chip[data-view="team"]');
await until(page, `document.body.classList.contains('view-team') && document.querySelectorAll('#teams .tm-col').length === 3`, 'three columns');
for (const t of keptFold) await setFold(t, true);
await sleep(400);
const L5 = await layoutOnPage(page);
await page.resize(1000, 900);
await until(page, `document.querySelectorAll('#teams .tm-col').length === 2`, 'two columns');
await sleep(700);
const L6 = await layoutOnPage(page);
const st6 = await stored();
ok(st6?.cols === 2 && J(st6.columns) === J(L6) && J(L6.flat().sort()) === J(L5.flat().sort()), 'the narrower window re-deals into two columns, every team once, and saves it', J({ L5, L6, st6 }));
// Row-wise order, each to the shortest by expanded height: the first two go
// one to each column (leftmost first).
const rowWise = (cols) => { const out = []; for (let i = 0; i < Math.max(...cols.map((c) => c.length)); i++) for (const c of cols) if (c[i]) out.push(c[i]); return out; };
ok(L6[0][0] === rowWise(L5)[0] && L6[1][0] === rowWise(L5)[1], 'dealt in the old layout\'s row-wise order: its first row\'s first two head the two columns', J({ order: rowWise(L5), L6 }));
ok(J(await foldedOnPage(page)) === J(keptFold), 'the folds go with the teams');
if (shots) await page.shot(`${shots}/teams-resize-3-to-2.png`, null, { full: true });

console.log('\na team renamed keeps its column, its place and its fold (QA, #90 T1)');
// The board rewrites the stored layout at a rename; the page had read its
// copy before, took the old id for a team gone and the new one for a team
// new (bottom of the shortest column, fold lost), and saved that over the
// board's. Two ways in: renamed from the board view, then Teams chosen; and
// renamed while Teams is open.
const renameFloor = (channel, to) => fetch(`${hop}/api/admin/rename/floor`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: J({ channel, to }) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const byName = (L, from, to) => L.map((c) => c.map((t) => (t === from ? to : t)));
const L7 = await layoutOnPage(page);
// A team that is not first in its column, folded, so its place and its fold are both seen.
const RT = L7.find((c) => c.length > 1)?.[1] ?? L7.flat()[0];
await setFold(RT, true);
await sleep(600);
const F7 = await foldedOnPage(page);
await page.press('#view-switch .chip[data-view="board"]');
await until(page, `!document.body.classList.contains('view-team')`, 'the board view');
const RT2 = `${RT}-r`;
const rn1 = await renameFloor(RT, RT2);
ok(rn1.status === 200, `the fixture: ${RT} renamed ${RT2} on the board`, J(rn1));
for (let i = 0; i < 40 && !((await floorJson()).renamed ?? []).some((x) => x.kind === 'channel' && x.from === RT); i++) await sleep(250);
await sleep(2500);
await page.press('#view-switch .chip[data-view="team"]');
await until(page, `document.querySelector('#teams .tm-card[data-tm-team="${RT2}"]')`, `the Teams view with ${RT2}`);
await sleep(1500);
const want1 = byName(L7, RT, RT2);
const wantF1 = F7.map((t) => (t === RT ? RT2 : t)).sort();
ok(J(await layoutOnPage(page)) === J(want1) && J(await foldedOnPage(page)) === J(wantF1), `renamed from the board view, then Teams: ${RT2} stands where ${RT} stood, folded`, J({ got: await layoutOnPage(page), want: want1, folded: await foldedOnPage(page) }));
const st7 = await stored();
ok(J(st7?.columns) === J(want1) && J([...(st7?.folded ?? [])].sort()) === J(wantF1), 'and the board\'s layout is not saved over', J(st7));
const RT3 = `${RT}-r2`;
const rn2 = await renameFloor(RT2, RT3);
ok(rn2.status === 200, `the fixture: ${RT2} renamed ${RT3} while Teams is open`, J(rn2));
await until(page, `document.querySelector('#teams .tm-card[data-tm-team="${RT3}"]')`, `${RT3} on the open Teams view`);
await sleep(1500);
const want2 = byName(L7, RT, RT3);
const wantF2 = F7.map((t) => (t === RT ? RT3 : t)).sort();
ok(J(await layoutOnPage(page)) === J(want2) && J(await foldedOnPage(page)) === J(wantF2), `renamed while Teams is open: ${RT3} stands where it stood, folded`, J({ got: await layoutOnPage(page), want: want2, folded: await foldedOnPage(page) }));
const st8 = await stored();
ok(J(st8?.columns) === J(want2) && J([...(st8?.folded ?? [])].sort()) === J(wantF2), 'and the board keeps it there', J(st8));

console.log('\nthe desks beside a meeting (0.19.2, D7)');
// Every web-team desk is in a meeting in the fixture, so its own grid was
// never drawn while a box was, and 0.18.4 drew the team's desks into the
// box's grid: an outside desk kept its old state, its Autopilot ring
// included (costmo, 2026-12-13), and one taken out was drawn nowhere.
{
  const f9 = await floorJson();
  const busy = new Set(f9.meetings.flatMap((m) => m.members.map((x) => `${m.channel}/${x.agent}`)));
  const folded9 = new Set(await foldedOnPage(page));
  const free = (c) => c.desks.filter((d) => d.hosted?.live && !d.hidden && !busy.has(`${c.channel}/${d.agent}`)).map((d) => d.agent);
  const onPage = new Set((await layoutOnPage(page)).flat());
  const team = f9.channels.filter((c) => onPage.has(c.channel) && !folded9.has(c.channel)).find((c) => free(c).length >= 3);
  ok(!!team, 'the fixture: an open team with three desks in no meeting', J(f9.channels.map((c) => [c.channel, free(c)])));
  const [in1, in2, outside] = free(team);
  const post9 = (path, body) => fetch(`${hop}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: J(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const mk = await post9('/api/floor/meeting', { channel: team.channel, agents: [in1, in2], hold: true });
  const id9 = mk.body.room?.id;
  ok(mk.status === 200 && !!id9, `the fixture: ${in1} and ${in2} meet, ${outside} does not`, J(mk));
  const own9 = `#teams .tm-card[data-tm-team="${team.channel}"] > .tm-body > .tm-grid > .tm-tile`;
  await until(page, `document.querySelector('#teams .tm-meet[data-tm-meet="${id9}"] .tm-tile[data-tm-desk="${in1}"]')`, 'the box');
  const ring = (want) => until(page, `!!document.querySelector('${own9}[data-tm-desk="${outside}"] .bellAuto') === ${want}`, `${outside}'s ring ${want ? 'drawn' : 'gone'}`, 8000).then(() => true, () => false);
  const on9 = await post9('/api/floor/autopilot', { channel: team.channel, agents: [outside], on: true });
  ok(on9.status === 200 && await ring(true), `${outside}, beside the box, takes its Autopilot ring when it is turned on`, J(on9));
  await post9('/api/floor/autopilot', { channel: team.channel, agents: [outside], on: false });
  ok(await ring(false), 'and loses it when it is turned off');
  const rm = await post9('/api/floor/meeting/participants', { id: id9, remove: [in2] });
  ok(rm.status === 200 && await until(page, `document.querySelector('${own9}[data-tm-desk="${in2}"]') && !document.querySelector('#teams .tm-meet[data-tm-meet="${id9}"] .tm-tile[data-tm-desk="${in2}"]')`, `${in2} at its place`, 8000).then(() => true, () => false), `${in2}, taken out of a meeting that goes on, is at its place on the team`, J(rm));
  await post9('/api/floor/meeting/end', { id: id9, final: true });
}

console.log('\nanother window\'s save is drawn here, and a failed read is read again (0.19.8)');
// The layout was read once per building: a fold in one Teams window was not
// drawn in another until it reloaded, and one failed read stopped every save
// for the session (QA's #90 T2). The second window is wider (three columns
// to this one's two), so each would re-deal the other's save: the one that
// follows must not save its own, or the two would send each other to read
// for ever.
{
  const cardsNow = await page.evalJs(`document.querySelectorAll('#teams .tm-card').length`);
  const p2 = await open({ base: `${hop}/?floor=&view=team` });
  await p2.resize(1440, 900);
  await until(p2, `document.body.classList.contains('view-team') && document.querySelectorAll('#teams .tm-card').length === ${cardsNow}`, 'the second Teams window');
  await p2.evalJs(RECORD);
  await page.evalJs(RECORD);
  await sleep(2500);
  await clearPosts(page);
  await clearPosts(p2);
  const folded10 = await foldedOnPage(page);
  const T10 = (await layoutOnPage(page)).flat().find((t) => !folded10.includes(t));
  await setFold(T10, true);
  const drawnThere = await until(p2, `document.querySelector('#teams .tm-card[data-tm-team="${T10}"]')?.classList.contains('folded')`, `${T10} folded in the second window`, 8000).then(() => true, () => false);
  ok(drawnThere, `${T10} folded in one window is drawn folded in the other, with no reload`, J(await foldedOnPage(p2)));
  await sleep(3000);
  const sent = [(await posts(page, '/api/floor/teams-layout')).length, (await posts(p2, '/api/floor/teams-layout')).length];
  ok(J(sent) === J([1, 0]), 'one save in all: the window that follows saves nothing of its own, though it deals three columns to the other\'s two', J(sent));
  await setFold(T10, false);
  await until(p2, `!document.querySelector('#teams .tm-card[data-tm-team="${T10}"]')?.classList.contains('folded')`, `${T10} open again in the second window`, 8000).catch(() => {});
  await p2.close();

  // A window whose reads of the layout fail (the board answers 503) until the
  // Teams view has settled: the page reads again once its building is known,
  // which would mask the fault. With no BroadcastChannel, so the read again
  // is the draw's own, not one another window's save asked for.
  const FAIL_ONCE = `(() => { window.BroadcastChannel = undefined; window.__tlGets = 0; window.__tlFail = true; const f0 = window.fetch; window.fetch = (u, o) => { if (!(o && o.method && o.method !== 'GET') && String(u).includes('/api/floor/teams-layout')) { window.__tlGets++; if (window.__tlFail) return Promise.resolve(new Response(JSON.stringify({ error: 'down (check)' }), { status: 503, headers: { 'content-type': 'application/json' } })); } return f0(u, o); }; })();`;
  const p3 = await open({ base: `${hop}/?floor=&view=team` });
  await p3.resize(1000, 900);
  await p3.cmd('Page.addScriptToEvaluateOnNewDocument', { source: FAIL_ONCE });
  await p3.goto(`${hop}/?floor=&view=team`);
  await until(p3, `document.querySelectorAll('#teams .tm-card').length === ${cardsNow}`, 'the Teams view whose first read failed');
  await sleep(1500);
  const g0 = await p3.evalJs('window.__tlGets');
  ok(g0 >= 1, 'the fixture: its reads of the layout were answered 503', String(g0));
  await p3.evalJs('(window.__tlFail = false, 1)');
  const again = await until(p3, `window.__tlGets > ${g0}`, 'a read of the layout after the failed one', 12000).then(() => true, () => false);
  ok(again, 'a later draw reads the layout again', String(await p3.evalJs('window.__tlGets')));
  const folded11 = await foldedOnPage(p3);
  const T11 = (await layoutOnPage(p3)).flat().find((t) => !folded11.includes(t));
  await sleep(500);
  await p3.press(`#teams .tm-card[data-tm-team="${T11}"] .tm-fold`);
  await until(p3, `document.querySelector('#teams .tm-card[data-tm-team="${T11}"]').classList.contains('folded')`, `${T11} to fold`);
  let kept11 = false;
  for (let i = 0; i < 20 && !kept11; i++) { await sleep(250); kept11 = !!(await stored())?.folded?.includes(T11); }
  ok(kept11, `and the operator's next fold (${T11}) is saved`, J(await stored()));
  await p3.press(`#teams .tm-card[data-tm-team="${T11}"] .tm-fold`);
  await sleep(800);
  await p3.close();
}

await page.close();
console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} of ${total}`}`);
process.exit(fails ? 1 : 0);
