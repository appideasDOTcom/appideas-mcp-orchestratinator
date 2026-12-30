#!/usr/bin/env node
/**
 * The board view's 0.18.4 changes (site-designer's SPEC B and C): the bell
 * per agent and per floor, and the inline rename of an id (an agent's or a
 * floor's), with the persona as the button for the name-and-look dialog.
 * Rule 0 throughout: nothing that appears or goes moves anything else.
 *
 *   run-check-board-rename.sh <dir>       # the whole fixture; see there
 *
 * On seed-select.mjs's floor and host (h1): alpha has ann, bo (four
 * unread), cy, gil, di (held by an editor) and ed (no host); beta has fay.
 * The board's rules are test:rename's and test:floor's; this is the page.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { open } from './drive.mjs';

await import('../../../src/node-floor.js').catch((e) => { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; });
const REPO = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const Database = createRequire(`${REPO}/package.json`)('better-sqlite3');

const base = process.argv[2] ?? 'http://localhost:8958';
const SHOTS = process.argv[3];
const DB = process.argv[4];
const WORK = process.argv[6];
let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => { total++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) fails++; };
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const db = new Database(DB);
const HK = { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' };
const work = () => readFileSync(WORK, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const chatsTo = (agent) => work().filter((w) => w.kind === 'chat' && w.agent === agent && /^nudge\b/.test(String(w.payload?.text ?? ''))).length;
const renameItems = () => work().filter((w) => w.kind === 'rename');
const fl = () => fetch(`${base}/api/floor`).then((r) => r.json());
const js = (p, expr) => p.evalJs(`JSON.stringify(${expr})`).then(JSON.parse);
const until = (p, expr, what, timeout = 12000) => p.waitFor(expr, { timeout }).catch(() => { throw new Error(`${what} — not in ${timeout / 1000} s`); });
const onBoard = async (fn, what, timeout = 12000) => { const end = Date.now() + timeout; while (!(await fn())) { if (Date.now() > end) throw new Error(`${what} — not in ${timeout / 1000} s`); await new Promise((x) => setTimeout(x, 150)); } };
const event = (ev) => fetch(`${base}/api/host/events`, { method: 'POST', headers: HK, body: JSON.stringify({ host_id: 'h1', events: [ev] }) }).then((r) => r.status);
const mail = (to, n) => { for (let i = 0; i < n; i++) db.prepare(`INSERT INTO messages (channel, from_agent, to_agent, body) VALUES ('alpha', 'ann', ?, ?)`).run(to, JSON.stringify(`for ${to}, more ${i}`)); };
const readAll = (agent) => db.prepare(`UPDATE agents SET poll_cursor = (SELECT MAX(id) FROM messages) WHERE channel = 'alpha' AND agent = ?`).run(agent);

/**
 * Rule 0's reading: each line that holds a bell or a pencil (a floor's head,
 * an agent's first line), its size, and every box in it relative to the
 * line's own corner, with the words of the boxes that carry words. The line,
 * not the page: the rows under a line also move when the board's own words
 * change (a sub-line's "· 2 unread" is a button 2px taller than plain text,
 * a control from before 0.18.4 that this round does not touch), and that is
 * not a bell coming or going.
 */
const layout = (p, ch) => js(p, `(() => {
  const card = document.querySelector('.idbox[data-key="c|${ch}"]')?.closest('.channel');
  if (!card) return null;
  const out = {};
  const sel = '.agent-name, .agent-id, .channel-id, .channel-title, .presence, .state, .channel-stats, .id-slot, .b-bell, .idbox';
  const words = /agent-name|channel-title|presence|state|channel-stats/;
  // An agent's row since site-designer's B1 change: its first line, and the
  // bell in the row's own column. Measured from the row's corner; the line's
  // height is the row's first line's (the sub-line under it is the board's).
  for (const line of card.querySelectorAll('.channel-head, .agent')) {
    const key = line.classList.contains('agent') ? line.querySelector('.idbox')?.dataset.key : 'head';
    const R = line.getBoundingClientRect();
    const first = line.classList.contains('agent') ? line.querySelector('.agent-line').getBoundingClientRect() : R;
    const L = { x: R.x, y: R.y, width: R.width, height: first.height };
    const boxes = [];
    for (const e of line.querySelectorAll(sel)) {
      const r = e.getBoundingClientRect();
      const cls = e.className.split(' ')[0];
      boxes.push({ k: cls + '#' + boxes.filter((b) => b.cls === cls).length, cls, inLine: !!e.closest('.agent-line'), x: r.x - L.x, y: r.y - L.y, w: r.width, h: r.height, t: words.test(e.className) ? e.textContent.replace(/\\s+/g, ' ').trim() : null });
    }
    out[key] = { w: L.width, h: L.height, boxes };
  }
  return out;
})()`);
/**
 * What moved between two readings. A line that changed its height wrapped
 * (the failure Rule 0 is about). A box whose words changed (a state chip,
 * the stats) is held by whichever edge stayed, and the boxes after it on its
 * line by their distance from it; everything else to the pixel (a state
 * chip's age ticking can move a box a fraction).
 */
const moved = (A, B) => {
  const out = [];
  for (const key of Object.keys(A)) {
    const a = A[key];
    const b = B[key];
    if (!b) { out.push(`${key}: gone`); continue; }
    if (Math.abs(a.h - b.h) >= 1) out.push(`${key}: the line is ${b.h}px tall, was ${a.h}px (it wrapped)`);
    let shift = 0;
    for (const x of a.boxes) {
      const y = b.boxes.find((z) => z.k === x.k);
      if (!y) { out.push(`${key} ${x.k}: gone`); continue; }
      if (x.t !== y.t) {
        const left = Math.abs(x.x + (x.inLine ? shift : 0) - y.x) < 1;
        const right = Math.abs(x.x + x.w - (y.x + y.w)) < 1;
        if (!left && !right) out.push(`${key} ${x.k} ("${x.t}" → "${y.t}"): ${x.x},${x.w} → ${y.x},${y.w}`);
        if (left && x.inLine) shift += y.w - x.w;
        continue;
      }
      if ([x.x + (x.inLine ? shift : 0) - y.x, x.y - y.y, x.w - y.w, x.h - y.h].some((d) => Math.abs(d) >= 1)) out.push(`${key} ${x.k}: ${[x.x, x.y, x.w, x.h].map(Math.round)} → ${[y.x, y.y, y.w, y.h].map(Math.round)}`);
    }
  }
  return out;
};
const bell = (p, sel) => js(p, `(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return null; const cs = getComputedStyle(b); return { cls: b.getAttribute('class'), vis: cs.visibility, count: b.querySelector('.b-count')?.textContent ?? null, title: b.title, keys: b.dataset.keys ?? null }; })()`);
// The field's overlay (C2 as amended, 10376): where it starts against the
// id, how far short of the row's bell it stops, its width, whether what is
// typed is clipped, whether ✓ and ✕ are inside it, and whether it lies over
// the line's words (a presence word or a chip, the point under its middle).
const overOf = (p, key) => js(p, `(() => {
  const b = document.querySelector('.idbox[data-key="${key}"]'); const o = b?.querySelector('.id-over'); if (!o) return null;
  const row = b.closest('.agent, .channel-head');
  const bell = row.querySelector(':scope > .b-bell, :scope > .b-bell-slot');
  const R = o.getBoundingClientRect(), I = b.querySelector('.agent-id, .channel-id').getBoundingClientRect(), f = o.querySelector('.id-edit');
  const inside = (e) => { const r = e.getBoundingClientRect(); return r.left >= R.left - 0.5 && r.right <= R.right + 0.5; };
  // Every word on the line that starts under the overlay is covered whole,
  // top to bottom (a chip is taller than the id: walk184's shot showed one
  // peeking above and below a field the id's height).
  const covers = [...row.querySelectorAll('.agent-line .presence, .agent-line .state')].filter((e) => e.getBoundingClientRect().left < R.right - 30).every((e) => {
    const r = e.getBoundingClientRect(); const x = r.left + 4;
    return [r.top + 1, r.top + r.height / 2, r.bottom - 1].every((y) => o.contains(document.elementFromPoint(x, y)));
  });
  return { left: R.left - I.left, gap: bell.getBoundingClientRect().left - R.right, w: R.width, want: Math.max(160, bell.getBoundingClientRect().left - 8 - I.left), clip: f.scrollWidth > f.clientWidth, buttonsIn: inside(o.querySelector('.id-ok')) && inside(o.querySelector('.id-cancel')), covers };
})()`);
const idText = (p, key) => js(p, `(() => { const b = document.querySelector('.idbox[data-key="${key}"]'); if (!b) return null; const f = b.querySelector('.id-edit'); return { edit: !!f, value: f ? f.value : b.querySelector('.agent-id, .channel-id')?.textContent, focus: !!f && document.activeElement === f, ok: !!b.querySelector('.id-ok'), okOff: !!b.querySelector('.id-ok')?.disabled, cancel: !!b.querySelector('.id-cancel'), glass: !!b.querySelector('.id-glass'), pencilVis: b.querySelector('.pencil') ? getComputedStyle(b.querySelector('.pencil')).visibility : null }; })()`);
const subOf = (p, ch, agent) => js(p, `(() => { const b = document.querySelector('.idbox[data-key="a|${ch}|${agent}"]'); const row = b?.closest('.agent'); const s = row?.querySelector('.agent-sub'); return s ? { text: s.textContent.trim(), note: s.classList.contains('id-note'), danger: s.classList.contains('danger') } : null; })()`);

const p = await open({ base, view: 'board' });
await p.resize(1400, 1000);

console.log('\nthe bells (SPEC B): shown only while someone is due, and nothing moves');
await until(p, `!!document.querySelector('.b-bell[data-agent="bo"].shown')`, 'bo\'s bell came up (four unread)');
let b = await bell(p, '.b-bell[data-agent="bo"]');
ok(b.vis === 'visible' && /\bdue\b/.test(b.cls) && /Types “nudge” into Bo's window on testbox/.test(b.title), 'bo has mail: its bell stands after its state, due, and its hover says what it does', JSON.stringify(b));
ok(await js(p, `[...document.querySelectorAll('.b-bell')].every((x) => x.querySelectorAll('svg').length === 1 && x.querySelector('svg.lw-bellg') && [...x.querySelectorAll('path')].map((q) => q.getAttribute('d')).join('|') === [...new DOMParser().parseFromString(window.orchBellGlyph, 'image/svg+xml').querySelectorAll('path')].map((q) => q.getAttribute('d')).join('|'))`), 'every bell draws the service bell the floor and Needs you draw (floor.js\'s BELL_GLYPH), once');
b = await bell(p, '.b-bell[data-agent="ann"]');
ok(b.vis === 'hidden' && !/shown/.test(b.cls), 'ann has nothing waiting: its bell\'s slot is there and empty', JSON.stringify(b));
ok((await bell(p, '.b-bell[data-agent="ed"]'))?.vis === 'hidden', 'ed (no computer runs it) has no bell: the board would not nudge it');
b = await bell(p, '.b-bell-all[data-channel="alpha"]');
ok(b.vis === 'visible' && b.count === '1' && JSON.parse(b.keys).length === 1, 'alpha\'s head: a bell with a count of 1', JSON.stringify(b));
ok((await bell(p, '.b-bell-all[data-channel="beta"]'))?.vis === 'hidden', 'beta\'s head: nobody due, nothing shown');
if (SHOTS) await p.shot(`${SHOTS}/br-1-bells.png`, '.channel', { scale: 2 });
const L0 = await layout(p, 'alpha');
readAll('bo');
await until(p, `!document.querySelector('.b-bell[data-agent="bo"]').classList.contains('shown')`, 'bo\'s bell went once its mail was read');
// The rows' words come from /api/state and the bell from /api/floor, two
// polls: the layout is read once both have drawn the change.
await until(p, `!/unread/.test(document.querySelector('.idbox[data-key="a|alpha|bo"]').closest('.agent').querySelector('.agent-sub').textContent)`, 'bo\'s row says its mail was read');
await new Promise((x) => setTimeout(x, 400));
const L1 = await layout(p, 'alpha');
let m = moved(L0, L1);
ok(Object.values(L0).reduce((n, l) => n + l.boxes.length, 0) > 40 && m.length === 0, `Rule 0: bo's bell and the floor's going moved none of ${Object.values(L0).reduce((n, l) => n + l.boxes.length, 0)} boxes on the card's ${Object.keys(L0).length} lines`, m.slice(0, 4).join(' | '));
mail('bo', 2);
await until(p, `document.querySelector('.b-bell[data-agent="bo"]').classList.contains('shown')`, 'bo\'s bell came back with new mail');
await until(p, `/2 unread/.test(document.querySelector('.idbox[data-key="a|alpha|bo"]').closest('.agent').querySelector('.agent-sub').textContent)`, 'bo\'s row says its new mail');
await new Promise((x) => setTimeout(x, 400));
m = moved(L0, await layout(p, 'alpha'));
ok(m.length === 0, 'and coming back moved nothing either', m.slice(0, 4).join(' | '));

console.log('\none bell, then nudge all');
await p.press('.b-bell[data-agent="bo"]');
await onBoard(() => chatsTo('bo') === 1, 'bo was sent the nudge');
ok(chatsTo('bo') === 1, 'a press on bo\'s bell types "nudge" into bo, once');
await until(p, `!document.querySelector('.b-bell[data-agent="bo"]').classList.contains('due')`, 'bo\'s bell went quiet after the nudge');
b = await bell(p, '.b-bell[data-agent="bo"]');
ok(b.vis === 'visible' && !/\bdue\b/.test(b.cls) && /was just nudged/.test(b.title), 'just nudged: the bell stays, quiet, and says so', JSON.stringify(b));
await p.press('.b-bell[data-agent="bo"]');
await new Promise((x) => setTimeout(x, 1200));
ok(chatsTo('bo') === 1, 'a quiet bell sends nothing more');
mail('cy', 1); mail('gil', 2);
await until(p, `document.querySelector('.b-bell-all[data-channel="alpha"] .b-count')?.textContent === '2'`, 'alpha\'s count reads 2 (cy and gil; bo was just nudged)');
const xs = await js(p, `['bo', 'cy', 'gil'].map((a) => Math.round(document.querySelector('.b-bell[data-agent="' + a + '"]').getBoundingClientRect().x))`);
ok(xs.every((x) => x === xs[0]), 'every agent\'s bell stands at one x, in the row\'s own column (site-designer\'s B1 change)', JSON.stringify(xs));
const L2 = await layout(p, 'alpha');
await p.press('.b-bell-all[data-channel="alpha"]');
await onBoard(() => chatsTo('cy') === 1 && chatsTo('gil') === 1, 'cy and gil were sent the nudge', 20000);
ok(chatsTo('cy') === 1 && chatsTo('gil') === 1 && chatsTo('bo') === 1 && chatsTo('ann') === 0, 'the floor\'s bell nudges the due agents only: cy and gil, not bo again, not ann');
if (SHOTS) {
  await p.shot(`${SHOTS}/br-2-after-nudge-all.png`, '.channel', { scale: 2 });
  await p.scheme('light');
  await new Promise((x) => setTimeout(x, 200));
  await p.shot(`${SHOTS}/br-2-after-nudge-all-light.png`, '.channel', { scale: 2 });
  await p.scheme(null);
}
await until(p, `!document.querySelector('.b-bell-all[data-channel="alpha"]').classList.contains('shown')`, 'the floor\'s bell went with nobody due');
await new Promise((x) => setTimeout(x, 400));
m = moved(L2, await layout(p, 'alpha'));
ok(m.length === 0, 'Rule 0: the count going moved nothing', m.slice(0, 4).join(' | '));

console.log('\nthe pencil (SPEC C): on hover, in a slot always there');
const before = await idText(p, 'a|alpha|ann');
ok(before.pencilVis === 'hidden', 'ann\'s pencil is hidden until hover', JSON.stringify(before));
const L3 = await layout(p, 'alpha');
const hov = await p.hover('.idbox[data-key="a|alpha|ann"]', { held: () => idText(p, 'a|alpha|ann') });
ok(hov.pencilVis === 'visible', 'hovering the row shows it', JSON.stringify(hov));
m = moved(L3, await layout(p, 'alpha'));
ok(m.length === 0, 'Rule 0: the pencil showing moved nothing', m.slice(0, 4).join(' | '));

console.log('\nan old host refuses, in words, and the field stays');
await p.press('.pencil[data-agent="ann"]');
await until(p, `document.activeElement?.classList.contains('id-edit')`, 'the id became a field, focused');
let t = await idText(p, 'a|alpha|ann');
ok(t.edit && t.value === 'ann' && t.focus && t.ok && t.okOff && t.cancel, 'the field holds "ann", focused; ✓ (off until it changes) and ✕ take the slots', JSON.stringify(t));
m = moved(L3, await layout(p, 'alpha'));
ok(m.length === 0, 'Rule 0: the field opened over the line, and nothing in the card moved, the id and its slots included', m.slice(0, 4).join(' | '));
let g = await overOf(p, 'a|alpha|ann');
ok(g && Math.abs(g.left) <= 1 && Math.abs(g.w - g.want) <= 1 && g.buttonsIn && g.covers, 'C2 (amended): the field runs from the id\'s left edge to 8 px short of the bell, at least 160 px, ✓ and ✕ inside its right end, over the line\'s words', JSON.stringify(g));
await p.evalJs(`(() => { const f = document.activeElement; f.setSelectionRange(0, f.value.length); return 1; })()`);
await p.type('Anna B!');
t = await idText(p, 'a|alpha|ann');
ok(t.value === 'anna-b' && !t.okOff, 'what is typed keeps an id\'s alphabet: "Anna B!" reads "anna-b", and ✓ is live', JSON.stringify(t));
await p.type('-the-long-one');
g = await overOf(p, 'a|alpha|ann');
if (SHOTS) {
  await p.shot(`${SHOTS}/br-4-field.png`, '.channel', { scale: 2 });
  await p.scheme('light');
  await new Promise((x) => setTimeout(x, 200));
  await p.shot(`${SHOTS}/br-4-field-light.png`, '.channel', { scale: 2 });
  await p.scheme(null);
}
ok(g && !g.clip, 'a long id is not clipped: "anna-b-the-long-one" fits the field (walk184 c3: two or three characters showed)', JSON.stringify(g));
await p.evalJs(`(() => { const f = document.activeElement; f.setSelectionRange(0, f.value.length); return 1; })()`);
await p.type('anna-b');
await p.key('Enter');
await until(p, `/runs a build from before renames/.test(document.querySelector('.idbox[data-key="a|alpha|ann"]')?.closest('.agent')?.querySelector('.agent-sub')?.textContent ?? '')`, 'the old host\'s refusal stood in the sub-line');
let s = await subOf(p, 'alpha', 'ann');
t = await idText(p, 'a|alpha|ann');
ok(s.danger && /testbox runs a build from before renames.*Update it, then rename again\./.test(s.text) && t.edit && t.value === 'anna-b', 'the sub-line says why in the board\'s words, and the field holds what was typed', `${JSON.stringify(s)} ${JSON.stringify(t)}`);
ok((await fl()).channels.find((c) => c.channel === 'alpha').desks.some((d) => d.agent === 'ann'), 'and nothing was renamed');

console.log('\nEsc puts the id back');
await p.key('Escape');
await until(p, `!document.querySelector('.idbox[data-key="a|alpha|ann"] .id-edit')`, 'the field closed');
t = await idText(p, 'a|alpha|ann');
s = await subOf(p, 'alpha', 'ann');
ok(!t.edit && t.value === 'ann' && !s.note, 'Esc: "ann" again, and the usual sub-line', `${JSON.stringify(t)} ${JSON.stringify(s)}`);

// A host that takes renames, as 0.18.4's does (its registration says renames: true).
db.prepare(`UPDATE hosts SET renames = 1 WHERE host_id = 'h1'`).run();

console.log('\na name already on the board is refused');
await p.press('.pencil[data-agent="ann"]');
await until(p, `document.activeElement?.classList.contains('id-edit')`, 'the field again');
await p.evalJs(`(() => { const f = document.activeElement; f.setSelectionRange(0, f.value.length); return 1; })()`);
await p.type('bo');
await p.key('Enter');
await until(p, `/already in use/.test(document.querySelector('.idbox[data-key="a|alpha|ann"]')?.closest('.agent')?.querySelector('.agent-sub')?.textContent ?? '')`, 'the taken refusal stood');
s = await subOf(p, 'alpha', 'ann');
ok(s.danger && s.text === 'bo is already in use on this board.', 'the sub-line: "bo is already in use on this board."', JSON.stringify(s));
// Its colour, in both themes (OR-215, OR-228): red, not the sub-line's own
// grey (the rule once named a colour defined nowhere), and readable on the
// ground it is drawn on. The contrast is what holds the rule itself: put
// back to the fixed red it had, `var(--danger, #c0392b)`, the note is red
// in both themes and 2.88:1 in dark (QA, 0.20.7). 4.5:1 is small text's.
for (const theme of ['light', 'dark']) {
  await p.scheme(theme);
  await new Promise((r) => setTimeout(r, 150));
  const c = await js(p, `(() => {
    const rgba = (c) => { const n = (c.replace(/^color\\(srgb/, '').match(/[\\d.]+/g) ?? []).map(Number); return [...(/^color\\(/.test(c) ? n.slice(0, 3).map((v) => Math.round(v * 255)) : n.slice(0, 3)), n[3] ?? 1]; };
    const ground = (el) => { for (let e = el; e; e = e.parentElement) { const b = rgba(getComputedStyle(e).backgroundColor); if (b[3] === 1) return b.slice(0, 3); if (b[3] > 0) return null; } return null; };
    const lum = (c) => c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, k) => t + v * [0.2126, 0.7152, 0.0722][k], 0);
    const note = document.querySelector('.agent-sub.id-note.danger');
    const plain = [...document.querySelectorAll('.agent-sub')].find((x) => !x.classList.contains('id-note'));
    if (!note || !plain) return null;
    const ink = rgba(getComputedStyle(note).color).slice(0, 3), on = ground(note);
    const [hi, lo] = on ? [lum(ink), lum(on)].sort((a, b) => b - a) : [];
    return { note: ink, plain: rgba(getComputedStyle(plain).color).slice(0, 3), on, ratio: on ? Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100 : null };
  })()`);
  ok(!!c && c.note[0] > c.note[1] + 60 && c.note[0] > c.note[2] + 60 && c.note.join() !== c.plain.join(), `in ${theme} the refusal is red, not the sub-line's own colour`, JSON.stringify(c));
  ok(c?.ratio >= 4.5, `and in ${theme} it is at least 4.5:1 on the ground it stands on`, JSON.stringify(c));
}
await p.scheme(null);
await p.type('x');
s = await subOf(p, 'alpha', 'ann');
t = await idText(p, 'a|alpha|ann');
ok(!s.note && t.focus && t.value === 'box', 'typing again takes the refusal away, and the field keeps its focus and text', `${JSON.stringify(s)} ${JSON.stringify(t)}`);

console.log('\nEnter saves: the new id at once, "Renaming…" until the host says');
await p.evalJs(`(() => { const f = document.activeElement; f.setSelectionRange(0, f.value.length); return 1; })()`);
await p.type('anna');
await p.key('Enter');
await until(p, `!!document.querySelector('.idbox[data-key="a|alpha|anna"]')`, 'the row reads anna');
t = await idText(p, 'a|alpha|anna');
s = await subOf(p, 'alpha', 'anna');
ok(t.value === 'anna' && t.glass && s.text === 'Renaming…' && !s.danger, 'the id reads "anna", the hourglass in its slots and "Renaming…" under it', `${JSON.stringify(t)} ${JSON.stringify(s)}`);
if (SHOTS) {
  // The hourglass at rest (reduced motion), so it reads as one: mid-turn at
  // this size it is a squiggle (site-designer, 10362).
  await p.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await new Promise((x) => setTimeout(x, 200));
  await p.shot(`${SHOTS}/br-3-renaming.png`, '.channel', { scale: 2 });
  await p.shot(`${SHOTS}/br-3-renaming-glass.png`, '.idbox[data-key="a|alpha|anna"]', { scale: 6 });
  await p.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: '' }] });
}
await onBoard(() => renameItems().some((w) => w.agent === 'ann' && w.payload?.to?.agent === 'anna'), 'the host was asked to rename ann');
ok(renameItems().length === 1, 'the host was asked once, under the old name, for the new one');
const f1 = await fl();
ok(f1.channels.find((c) => c.channel === 'alpha').desks.some((d) => d.agent === 'anna') && (f1.renamed ?? []).some((r) => r.from === 'ann' && r.to === 'anna'), 'the floor reads anna, and says the rename in renamed[]');
await event({ type: 'renamed', channel: 'alpha', agent: 'anna' });
await until(p, `!document.querySelector('.idbox[data-key="a|alpha|anna"] .id-glass')`, 'the hourglass went with the host\'s word');
s = await subOf(p, 'alpha', 'anna');
ok(!s.note, 'the host said renamed: the usual sub-line is back', JSON.stringify(s));

console.log('\na floor, saved with ✓');
await p.hover('.idbox[data-key="c|beta"]');
await p.press('.pencil[data-kind="channel"][data-channel="beta"]');
await until(p, `document.activeElement?.classList.contains('id-edit')`, 'beta\'s field');
g = await overOf(p, 'c|beta');
ok(g && Math.abs(g.left) <= 1 && Math.abs(g.w - g.want) <= 1 && g.buttonsIn, 'a floor\'s field runs from its id to 8 px short of the floor\'s bell, at least 160 px', JSON.stringify(g));
await p.evalJs(`(() => { const f = document.activeElement; f.setSelectionRange(0, f.value.length); return 1; })()`);
await p.type('lab');
await p.press('.idbox[data-key="c|beta"] .id-ok');
await until(p, `!!document.querySelector('.idbox[data-key="c|lab"]')`, 'the card reads lab');
const head = await js(p, `(() => { const c = document.querySelector('.idbox[data-key="c|lab"]').closest('.channel'); return { stats: c.querySelector('.channel-stats').textContent.trim(), note: c.querySelector('.channel-stats').classList.contains('id-note') }; })()`);
ok(head.note && head.stats === 'Renaming… 1 agent', 'the head says "Renaming… 1 agent" in the stats\' place', JSON.stringify(head));
await event({ type: 'renamed', channel: 'lab', agent: 'fay' });
await until(p, `!document.querySelector('.idbox[data-key="c|lab"]').closest('.channel').querySelector('.channel-stats').classList.contains('id-note')`, 'the stats came back');
ok(true, 'and the stats are back once the host said it');

console.log('\n✕ cancels; the persona is the name-and-look button');
await p.hover('.idbox[data-key="a|alpha|cy"]');
await p.press('.pencil[data-agent="cy"]');
await until(p, `document.activeElement?.classList.contains('id-edit')`, 'cy\'s field');
await p.type('zz');
await p.press('.idbox[data-key="a|alpha|cy"] .id-cancel');
await until(p, `!document.querySelector('.idbox[data-key="a|alpha|cy"] .id-edit')`, 'the field closed');
const xt = await idText(p, 'a|alpha|cy');
ok(xt?.value === 'cy' && !xt.glass, '✕: "cy" again at once, with no hourglass', JSON.stringify(xt));
// A save would show "cy" too until the board answers, so the board is asked.
await new Promise((x) => setTimeout(x, 2000));
const fx = await fl();
ok(fx.channels.find((c) => c.channel === 'alpha').desks.some((d) => d.agent === 'cy') && !(fx.renamed ?? []).some((r) => r.from === 'cy') && renameItems().filter((w) => w.agent === 'cy').length === 0, '…and two seconds on, the board still has cy, renamed nothing and asked no host');
await p.press('.persona-btn[data-agent="cy"]');
await until(p, `!!document.querySelector('#dlg[open] #persona-name')`, 'the name-and-look dialog');
ok(true, 'a press on the name opens the name-and-look dialog');
await p.key('Escape');

console.log('\na page loaded on the old ids follows them (walk184 LOW)');
const p2 = await open({ base });
await p2.goto(`${base}/?popout=1&channel=alpha&agent=ann`);
await until(p2, `/[?&]agent=anna(&|$)/.test(location.search)`, 'the popout\'s address read anna');
await new Promise((x) => setTimeout(x, 1500));
const pop = await js(p2, `({ search: location.search, gone: /no longer on the board/.test(document.body.textContent), name: window.name })`);
ok(/channel=alpha/.test(pop.search) && !pop.gone && /anna/.test(pop.name), 'a popout opened on alpha/ann reads alpha/anna: its address and its window name, and never "no longer on the board"', JSON.stringify(pop));
await p2.goto(`${base}/?floor=beta`);
await until(p2, `location.search === '?floor=lab'`, 'the floor tab\'s address read lab');
ok(true, 'a floor tab opened on ?floor=beta reads ?floor=lab, not all floors');
await p2.close?.();

// The two refusals this check asks for are 409s, which the browser logs as network errors.
const said = p.console().filter((l) => !/favicon|ERR_CONNECTION/.test(l) && !/status of 409 \(Conflict\) .*\/api\/admin\/rename\/agent/.test(l));
ok(said.length === 0, 'no console warnings or errors', said.slice(0, 3).join(' | '));
console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} of ${total}`}`);
process.exit(fails ? 1 : 0);
