// The Needs you and Meetings windows with nothing in them (0.17.13 item 14;
// costmo: "make sure that an empty Meetings panel looks correct in the core
// and Desktop apps as well. I have honestly never seen a truly empty one since
// it also shows history"). A fresh board: no desks, no meetings, no history.
// Each window draws the phone's empty block (.lw-empty: a 64 px glyph, a title
// and a muted line), and the shots in light and dark are for site-designer.
//
//   node --experimental-websocket check-empty-lists.mjs <board> <shots dir>
// run-check-empty-lists.sh starts the board and the browser.
import { open } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8953';
const shots = process.argv[3] ?? '/tmp';
let total = 0; let fails = 0;
const ok = (cond, msg, extra = '') => { total++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) fails++; };

const read = (page) => page.evalJs(`JSON.stringify((() => {
  const e = document.querySelector('.lw-empty');
  const g = e?.querySelector('svg');
  return {
    title: e?.querySelector('.lw-empty-title')?.textContent ?? null,
    detail: e?.querySelector('.lw-empty-detail')?.textContent ?? null,
    glyph: g ? Math.round(g.getBoundingClientRect().width) : null,
    paths: g ? g.querySelectorAll('path, circle').length : 0,
    labels: [...document.querySelectorAll('.lw-label')].map((x) => x.textContent),
    quiet: [...document.querySelectorAll('.lw-quiet')].map((x) => x.textContent),
    h1: document.querySelector('.lw-top h1')?.textContent ?? null,
  };
})())`).then(JSON.parse);

for (const [kind, title, detail, h1] of [
  ['meetings', 'No meetings are open.', 'Select two or more agents on a team, then choose Meeting room.', 'Meetings'],
  ['needs', 'Nobody needs you', 'Anyone who needs you will show up here.', 'Needs you'],
]) {
  console.log(`\nan empty ${h1} window`);
  const page = await open({ base: `${base}/?${kind}=1`, ready: `!!document.querySelector('.lw-top h1')` });
  await page.waitFor(`!!document.querySelector('.lw-empty')`, { timeout: 8000 }).catch(() => {});
  const r = await read(page);
  ok(r.h1 === h1, `the window is ${h1}`, JSON.stringify(r.h1));
  ok(r.title === title && r.detail === detail, 'it draws the empty block, with site-designer\'s words', JSON.stringify([r.title, r.detail]));
  ok(r.glyph === 64 && r.paths >= 2, 'under a 64 px glyph', JSON.stringify([r.glyph, r.paths]));
  ok(r.labels.length === 0 && r.quiet.length === 0, 'and nothing else: no section headings, no bare lines', JSON.stringify([r.labels, r.quiet]));
  for (const scheme of ['light', 'dark']) {
    await page.scheme(scheme);
    await page.shot(`${shots}/empty-${kind}-${scheme}.png`, null, { scale: 1 });
  }
  // 0.17.15 (QA's #84 F4): the earlier meetings read again and failing,
  // after a read that found none. The window says the failure rather than
  // "No meetings are open" over a list it could not read (`!lw.recentErr`).
  if (kind === 'meetings') {
    await page.evalJs(`(() => {
      const real = window.fetch;
      window.fetch = (u, o) => String(u).includes('api/floor/meetings') ? Promise.reject(new Error('the board did not answer (check-empty-lists)')) : real(u, o);
      window.dispatchEvent(new Event('focus'));
      return 1;
    })()`);
    await page.waitFor(`[...document.querySelectorAll('.lw-quiet b')].some((b) => b.textContent.includes('check-empty-lists'))`, { timeout: 5000 }).catch(() => {});
    const e = await read(page);
    const err = await page.evalJs(`[...document.querySelectorAll('.lw-quiet b')].map((b) => b.textContent).join(' | ')`);
    ok(e.title === null && /the board did not answer/.test(err), 'a later read that fails is said, not drawn over with the empty block', JSON.stringify([e.title, err]));
  }
  await page.close();
}

console.log(fails ? `\nFAIL · ${fails} of ${total} red` : `\nPASS · ${total} of ${total}`);
process.exit(fails ? 1 : 0);
