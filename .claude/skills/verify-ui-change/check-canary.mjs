#!/usr/bin/env node
/**
 * The protocol probe's banner on the floor (task 351): a host whose Claude
 * Code answered the probe differently shows the version, the host and each
 * row that differed, in the probe's own words; one that matched shows
 * nothing; one that could not be checked says why. The host's result arrives
 * as a `canary` event (host/index.js canaryCheck), posted here as that host.
 *
 *   .claude/skills/verify-ui-change/run-check-canary.sh <repo copy>
 */
import { open } from './drive.mjs';

await import('../../../src/node-floor.js').catch((e) => { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; });
const base = process.argv[2] ?? 'http://localhost:8953';
const SHOTS = process.argv[3];
let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => { total++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) fails++; };
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const say = (canary) => fetch(`${base}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' }, body: JSON.stringify({ host_id: 'h1', events: [{ type: 'canary', canary }] }) }).then((r) => r.status);
const banner = (p) => p.evalJs(`JSON.stringify((() => { const b = document.getElementById('floor-canary'); return { shown: !!b && !b.classList.contains('hidden') && b.getBoundingClientRect().height > 0, text: b?.textContent.replace(/\\s+/g, ' ').trim() ?? '' }; })())`).then(JSON.parse);
const waitBanner = (p, pred, what) => p.waitFor(`(() => { const b = document.getElementById('floor-canary'); const t = b?.textContent ?? ''; const shown = !!b && !b.classList.contains('hidden'); return (${pred})(shown, t); })()`, { timeout: 12000 }).catch(async () => { throw new Error(`${what} — not in 12 s; the banner reads ${JSON.stringify(await banner(p))}`); });

console.log('\nthe floor with every host\'s probe matching, or none run');
const page = await open({ base, view: 'floor', floor: 'alpha' });
await page.waitFor(`!!document.querySelector('.desk[data-agent="bo"]')`, { timeout: 12000 });
let b = await banner(page);
ok(!b.shown, 'no banner while nothing differed', JSON.stringify(b));

console.log('\na Claude Code that answered differently: one quiet line');
// costmo, 2026-12-02 (0.17.3), from a demo: "not so obnoxious and
// dismissable". One line a host (site-designer's shape, task 444): an amber
// dot, "Claude Code <v> on <host>: n of N checks differ", then details and ×.
const line = (p) => p.evalJs(`JSON.stringify((() => { const b = document.getElementById('floor-canary'); const it = b?.querySelector('.canary-item'); const d = b?.querySelector('[data-canary-more]'); return { h: Math.round(b?.getBoundingClientRect().height ?? 0), items: b?.querySelectorAll('.canary-item').length ?? 0, said: it?.querySelector('.canary-said')?.textContent ?? '', rows: [...(b?.querySelectorAll('li') ?? [])].filter((li) => li.checkVisibility()).length, more: !!b?.querySelector('.canary-more'), expanded: d?.getAttribute('aria-expanded') ?? null, label: d?.textContent ?? null, x: b?.querySelector('[data-canary-dismiss]')?.getAttribute('aria-label') ?? null, boxed: getComputedStyle(b).borderTopStyle !== 'none' || getComputedStyle(b).backgroundColor !== 'rgba(0, 0, 0, 0)', dot: !!b?.querySelector('.canary-dot') }; })())`).then(JSON.parse);
const press = (p, sel) => p.evalJs(`document.querySelector('#floor-canary ${sel}').click()`);
const shots = async (p, name) => { if (!SHOTS) return; for (const t of ['light', 'dark']) { await p.scheme?.(t); await new Promise((x) => setTimeout(x, 250)); await p.shot(`${SHOTS}/canary-${name}-${t}.png`, '#floor-canary', { scale: 2 }).catch(() => {}); } await p.scheme?.('light'); };
ok((await say({ version: '2.1.999', ok: false, total: 32, differed: [{ what: "command_lifecycle records are sent (the host's receipt)", saw: 'none seen' }, { what: 'an init names the session', saw: '{}' }] })) === 200, 'the fixture: the host says its probe found two rows different');
await waitBanner(page, '(s, t) => s && /2\\.1\\.999/.test(t)', 'the line appears');
let L = await line(page);
ok(L.said === 'Claude Code 2.1.999 on testbox: 2 of 32 checks differ', 'one line names the version, the host and how many of the checks differ', JSON.stringify(L));
ok(L.items === 1 && L.h > 0 && L.h <= 30 && L.dot && !L.boxed, 'one line, an amber dot, no box around it', JSON.stringify(L));
ok(!L.more && L.rows === 0 && L.expanded === 'false' && L.label === 'details', 'the rows are folded under "details" until asked for', JSON.stringify(L));
ok(L.x === 'Dismiss', 'and a × to dismiss it, named for a screen reader', JSON.stringify(L));
// site-designer's spacing (0.17.4): every gap on the line is the line's 6px,
// the × included (its 24px hit area is an ::after, so it pushes no glyph).
const gaps = JSON.parse(await page.evalJs(`JSON.stringify((() => {
  const line = document.querySelector('#floor-canary .canary-line'); const x = line.querySelector('[data-canary-dismiss]');
  const ink = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); };
  const kids = [...line.children].filter((e) => !e.classList.contains('canary-dot'));
  const out = []; for (let i = 1; i < kids.length; i++) out.push(Math.round((ink(kids[i]).left - ink(kids[i - 1]).right) * 10) / 10);
  const hit = getComputedStyle(x, '::after');
  return { out, hit: [hit.width, hit.height], h: Math.round(line.getBoundingClientRect().height) };
})())`));
ok(gaps.out.length >= 4 && gaps.out.every((g) => Math.abs(g - 6) <= 1), 'every gap on the line, the one before the × included, is 6px (site-designer, 0.17.4: it was 13.7 before the ×)', JSON.stringify(gaps));
ok(gaps.hit[0] === '24px' && gaps.hit[1] === '24px' && gaps.h <= 20, 'and the × still has a 24×24 hit area, the line no taller', JSON.stringify(gaps));
await shots(page, 'closed');
await press(page, '[data-canary-more]');
await page.waitFor(`!!document.querySelector('#floor-canary .canary-more')`, { timeout: 4000 }).catch(() => {});
L = await line(page);
ok(L.rows === 2 && L.expanded === 'true' && L.label === 'hide', 'details shows the rows, and reads "hide"', JSON.stringify(L));
b = await banner(page);
ok(/command_lifecycle records are sent \(the host's receipt\)/.test(b.text) && /none seen/.test(b.text) && /an init names the session/.test(b.text), 'each row in the probe\'s own words, with what it saw', b.text);
ok(/Desks keep running/.test(b.text), 'and says the desks are not held by it', b.text);
ok(await page.evalJs(`document.activeElement === document.querySelector('#floor-canary [data-canary-more]')`), 'focus stays on the details button through its redraw');
await shots(page, 'expanded');
await new Promise((r) => setTimeout(r, 2500));
ok((await line(page)).expanded === 'true', 'and a poll does not fold it again');
await press(page, '[data-canary-more]');
ok(!(await line(page)).more, 'hide folds it again');

console.log('\nthe ×: put away until the result changes');
await press(page, '[data-canary-dismiss]');
await waitBanner(page, '(s) => !s', 'the × puts it away');
ok(!(await banner(page)).shown, 'the × puts the line away, and the floor gives back its room');
await new Promise((r) => setTimeout(r, 2500));
ok(!(await banner(page)).shown, 'the next poll does not bring it back');
const again = await open({ base, view: 'floor', floor: 'alpha' });
await again.waitFor(`!!document.querySelector('.desk[data-agent="bo"]')`, { timeout: 12000 });
await new Promise((r) => setTimeout(r, 2500));
ok(!(await banner(again)).shown, 'nor does a reload (a new floor tab in this browser)', JSON.stringify(await banner(again)));
ok((await say({ version: '2.1.999', ok: false, total: 32, differed: [{ what: 'an init names the session', saw: '{}' }] })) === 200, 'the fixture: the same version, a different result');
await waitBanner(again, '(s, t) => s && /1 of 32 checks differs/.test(t)', 'a different result is said again');
ok((await line(again)).said === 'Claude Code 2.1.999 on testbox: 1 of 32 checks differs', 'a different result is said again', JSON.stringify(await line(again)));
ok((await say({ version: '2.1.1000', ok: false, total: 32, differed: [{ what: 'an init names the session', saw: '{}' }] })) === 200, 'the fixture: a new version, the same row');
await waitBanner(again, '(s, t) => s && /2\\.1\\.1000/.test(t)', 'a new version is said again');
ok(/2\.1\.1000/.test((await line(again)).said), 'and so is a new version');
await again.close?.();
await page.close?.();
const page2 = await open({ base, view: 'floor', floor: 'alpha' });
await page2.waitFor(`!!document.querySelector('.desk[data-agent="bo"]')`, { timeout: 12000 });

console.log('\nthe same Claude Code once it matches');
ok((await say({ version: '2.1.1000', ok: true, total: 32, differed: [] })) === 200, 'the fixture: the host says its probe matched');
await waitBanner(page2, '(s) => !s', 'the line goes');
ok(!(await banner(page2)).shown, 'and the line is gone');

console.log('\na probe that could not run');
ok((await say({ version: '2.1.999', error: 'its first message did not come back (Not logged in · Please run /login), so nothing could be compared' })) === 200, 'the fixture: the host says its probe could not run');
await waitBanner(page2, '(s, t) => s && /couldn.t be checked/.test(t)', 'the line says it could not be checked');
L = await line(page2);
ok(L.said === "Claude Code 2.1.999 on testbox couldn't be checked" && L.x === 'Dismiss' && !L.more, 'the same line, with details and ×', JSON.stringify(L));
await press(page2, '[data-canary-more]');
b = await banner(page2);
ok(/could not run: its first message did not come back \(Not logged in/.test(b.text), 'and details says why, in the host\'s words, never as a difference', b.text);
await shots(page2, 'error');

await page2.close?.();
console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${total - fails} of ${total}`);
process.exit(fails ? 1 : 0);
