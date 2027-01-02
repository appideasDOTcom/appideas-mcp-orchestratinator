#!/usr/bin/env node
/**
 * Needs you and Meetings, each in a window of its own (0.17.7; costmo,
 * 2026-12-04; site-designer's spec v1.1), on the mobile scratch board's
 * seed (a question, a permission in a standing meeting, mail for three
 * agents), through its hop as the relayed owner. run-check-listwin.sh starts
 * and stops the board.
 *
 *   check-listwin.mjs <hop-url> <shots-dir>
 *
 * 1. The floor's head: Needs you where "The floor" stood, amber with a count
 *    while a question or permission waits; Meetings blue with a count; Take
 *    a desk and History outlined; no "need you" on the totals line.
 * 2. Needs you opens a window of its own on a real press, and a second press
 *    opens no second window. The window's rows are the board's needs[],
 *    grouped by Teams by default, a team's meeting under its own heading,
 *    two nudges in a block one row. Group by Types and None, kept in this
 *    browser. Its columns follow the window's width.
 * 3. A row's bell nudges that agent (the board's row goes not-due); a row's
 *    menu marks its messages read (the row leaves); a press on a row opens
 *    that agent's chat in a window, at the press.
 * 4. Meetings opens a window: the open meetings with their faces, words,
 *    chips and a nudge bell; a press on one opens its room; the meeting's
 *    bell nudges it.
 * 5. Needs you pressed in a second tab while that window holds the list:
 *    the blank window the press opened is closed, and the holder asked over.
 */
import { open, attach, targets } from './drive.mjs';

const hop = process.argv[2] ?? 'http://127.0.0.1:8992';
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
const post = (path, body) => fetch(`${hop}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
const isList = (k) => (u) => new RegExp(`[?&]${k}=1`).test(u);

let f0 = await floorJson();
ok((f0.needs ?? []).filter((n) => n.type === 'nudge').length >= 3 && f0.needs.some((n) => n.type === 'question') && f0.meetings?.length === 2,
  'the fixture: a question, a permission, three agents with mail, two meetings', JSON.stringify((f0.needs ?? []).map((n) => [n.type, n.agent])));

console.log('\nthe floor\'s head');
const floor = await open({ base: `${hop}/?floor=web-team`, view: 'floor' });
await floor.resize(1300, 800);
await until(floor, `!document.getElementById('needs-btn').classList.contains('grey')`, 'the head drawn from a payload');
const head = await floor.evalJs(`JSON.stringify((() => {
  const b = (id) => { const e = document.getElementById(id); return { cls: e.className, n: e.querySelector('.obtn-n')?.hidden ? null : e.querySelector('.obtn-n')?.textContent ?? null, text: e.firstChild.textContent.trim(), left: e.getBoundingClientRect().left } };
  return { needs: b('needs-btn'), meetings: b('meetings'), take: b('take-desk'), history: b('history'), h2: !!document.querySelector('#floor .panel-head h2'), totals: document.getElementById('floor-totals').textContent };
})())`).then(JSON.parse);
const due = f0.needs.filter((n) => n.type !== 'nudge' || n.due).length;
ok(!head.h2 && head.needs.text === 'Needs you' && head.needs.left < head.take.left, '"The floor" is gone, and Needs you stands at the left of the head', JSON.stringify(head.needs));
ok(/\bamber\b/.test(head.needs.cls) && head.needs.n === String(due), 'amber while a question or permission waits, its count every item but one just nudged', `${head.needs.cls} ${head.needs.n} vs ${due}`);
ok(/\bblue\b/.test(head.meetings.cls) && head.meetings.n === '2' && head.meetings.text === 'Meetings', 'Meetings (renamed), blue with the count of meetings running', JSON.stringify(head.meetings));
ok(/\bobtn\b/.test(head.take.cls) && /\bobtn\b/.test(head.history.cls), 'Take a desk and History are the same outlined buttons');
ok(!/need you/.test(head.totals), 'the totals line no longer says "need you": the button does', head.totals);
if (shots) { await floor.shot(`${shots}/head-light.png`, '#floor .panel-head', { scale: 2 }); }
// The desktop app's keys (Window ▸ Needs you ⇧⌘N, Meetings ⇧⌘M): the app
// hands the strings to the page (orchKeys), and the buttons' hovers teach
// them. A browser is given none and names none.
const t0 = await floor.evalJs(`[document.getElementById('needs-btn').title, document.getElementById('meetings').title].join('|')`);
ok(!/\(/.test(t0), 'in a browser the buttons name no key', t0);
await floor.evalJs(`window.orchKeys.set({ needs: '⇧⌘N', meetings: '⇧⌘M' })`);
const t1 = await floor.evalJs(`[document.getElementById('needs-btn').title, document.getElementById('meetings').title].join('|')`);
// With two buildings the count is every building's, and Needs you's hover
// says so (site-designer, 7495); with one, the words are as they were.
const twoB = (f0.buildings?.length ?? 0) > 1;
ok(t1 === `What’s waiting on you${twoB ? ' in every building' : ''}, in its own window (⇧⌘N)|Meetings running now, and earlier ones to resume (⇧⌘M)`, `given the app's keys, each button's hover names its own${twoB ? ', and Needs you\'s says every building' : ''}`, t1);

// Safari counts a click as spent once its handler has awaited (QA's #80
// review, costmo's ruling): window.open must come before the lock is read.
// Both stubbed for one dispatched press, recording the order.
const order = JSON.parse(await floor.evalJs(`(async () => {
  const seen = [];
  const realOpen = window.open;
  const realQ = navigator.locks?.query?.bind(navigator.locks);
  const fake = window.__lwFake = { closed: false, close() { seen.push('close'); this.closed = true; }, focus() {}, location: { set href(v) { seen.push('href:' + v.replace(location.pathname, '/')); } } };
  window.open = (url) => { seen.push('open:' + String(url).replace(location.pathname, '/')); return fake; };
  if (realQ) navigator.locks.query = () => { seen.push('locks'); return realQ(); };
  try {
    document.getElementById('needs-btn').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 600, clientY: 60 }));
    await new Promise((r) => setTimeout(r, 400));
  } finally {
    window.open = realOpen;
    if (realQ) delete navigator.locks.query;
    fake.closed = true;
  }
  return JSON.stringify(seen);
})()`));
ok(order[0] === 'open:about:blank' && order[1] === 'locks' && order[2] === 'href:/?needs=1', 'a press opens the window before anything is awaited: blank, then the lock read, then sent to the list', JSON.stringify(order));

console.log('\nNeeds you, a window of its own');
await floor.press('#needs-btn');
const nw = await attach(isList('needs'));
await nw.resize(1100, 720);
await until(nw, `document.querySelectorAll('#listwin .lw-row').length > 0`, 'the Needs you window drawn');
const title = await nw.evalJs('document.title');
ok(title === 'Needs you', 'its title is "Needs you" (the desktop app lists it by that)', title);
await floor.press('#needs-btn');
await sleep(800);
const listWins = (await targets()).filter(isList('needs')).length;
ok(listWins === 1, 'a second press opens no second window (it is asked over, to the press)', String(listWins));
const read = (p) => p.evalJs(`JSON.stringify({
  heads: [...document.querySelectorAll('#listwin .lw-head')].map((h) => h.innerText.replace(/\\s+/g, ' ').trim()),
  rows: [...document.querySelectorAll('#listwin .lw-row')].map((r) => ({ key: r.dataset.key ?? null, keys: r.dataset.keys ?? null, cls: r.className, text: r.innerText.replace(/\\s+/g, ' ').trim() })),
  cols: document.querySelectorAll('#listwin .lw-col').length,
  grid: getComputedStyle(document.querySelector('#listwin .lw-cols, #listwin .lw-grid') ?? document.body).gridTemplateColumns,
})`).then(JSON.parse);
let r = await read(nw);
ok(r.heads.some((h) => /^DOCS-TEAM 2/.test(h)) && r.heads.some((h) => /^WEB-TEAM 3/.test(h)), 'grouped by Teams by default: a heading per team, with its count', JSON.stringify(r.heads));
ok(r.heads.some((h) => /In a meeting: Fran, Ben and 1 more/.test(h)), 'a team\'s meeting under a heading of its own, naming who is in it', JSON.stringify(r.heads));
const many = r.rows.find((x) => /lw-many/.test(x.cls));
ok(!!many && /2 agents/.test(many.text) && /(Fran and Dee|Dee and Fran)/.test(many.text), 'two nudges in one meeting are one row: "2 agents", their names', JSON.stringify(many));
ok(r.rows.some((x) => /k-question/.test(x.cls) && /Wren/.test(x.text) && /Question/.test(x.text)) && r.rows.some((x) => /k-permission/.test(x.cls) && /Permission: Bash/.test(x.text)),
  'a question and a permission, each on its type\'s ground, in the phone\'s words', JSON.stringify(r.rows.map((x) => x.text)));
ok(r.cols === 2, 'at 1100 wide, two sections, two columns (never more columns than sections)', String(r.cols));
if (shots) await nw.shot(`${shots}/needs-1100-teams.png`, null, { scale: 1, full: true });
await nw.resize(420, 800);
await sleep(400);
r = await read(nw);
ok(r.cols === 1, 'at 420 wide, one column', String(r.cols));
await nw.resize(1100, 720);

await nw.press('#listwin [data-lw="groups"]');
await until(nw, `!!document.getElementById('lw-menu')`, 'the Group by menu');
const menu = await nw.evalJs(`document.getElementById('lw-menu').innerText.replace(/\\s+/g, ' ').trim()`);
ok(/Group by/i.test(menu) && /None Every item, oldest first.*Teams By team, then by meeting.*Types/.test(menu), 'Group by offers None, Teams and Types, in the phone\'s order, each with its line', menu);
await nw.press('#lw-menu [data-id="types"]');
await until(nw, `[...document.querySelectorAll('#listwin .lw-head')].some((h) => /QUESTIONS/i.test(h.innerText))`, 'Types headings');
r = await read(nw);
ok(r.heads.some((h) => /^QUESTIONS 1/i.test(h)) && r.heads.some((h) => /^PERMISSIONS 1/i.test(h)) && r.heads.some((h) => /^MESSAGES WAITING 3/i.test(h)), 'grouped by Types: a heading per kind', JSON.stringify(r.heads));
const kept = await nw.evalJs(`localStorage.getItem('orch.needsGrouping')`);
ok(kept === 'types', 'the choice is kept in this browser', kept);
await nw.goto(`${hop}/?needs=1`);
await until(nw, `[...document.querySelectorAll('#listwin .lw-head')].some((h) => /QUESTIONS/i.test(h.innerText))`, 'Types after a reload');
ok(true, 'and a reload keeps it');
await nw.evalJs(`localStorage.setItem('orch.needsGrouping', 'teams'); location.reload(); 1`);
await until(nw, `[...document.querySelectorAll('#listwin .lw-head')].some((h) => /DOCS-TEAM/i.test(h.innerText))`, 'Teams again');

console.log('\na row\'s bell, menu and press');
const otto = (await floorJson()).needs.find((n) => n.type === 'nudge' && n.agent === 'ops');
await nw.press(`#listwin .lw-row[data-key="${otto.key}"] [data-lw="nudge"]`);
let after = null;
for (let i = 0; i < 30; i++) { after = (await floorJson()).needs.find((n) => n.agent === 'ops' && n.type === 'nudge'); if (after?.due === false) break; await sleep(300); }
ok(after?.due === false && !!after?.nudged_at, 'the row\'s bell nudges that agent: the board has it just nudged', JSON.stringify(after));
await until(nw, `!!document.querySelector('#listwin .lw-row[data-key="${after.key}"] .lw-bell.rung')`, 'the bell drawn quiet');
ok(true, 'and the bell is drawn quiet, outlined');
await nw.evalJs(`(() => { const r = document.querySelector('#listwin .lw-row[data-key="${after.key}"]'); const b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 60, clientY: b.top + 30 })); return 1; })()`);
await until(nw, `!!document.getElementById('lw-menu')`, 'the row\'s menu');
const rmenu = await nw.evalJs(`document.getElementById('lw-menu').innerText.replace(/\\s+/g, ' ').trim()`);
ok(/^Nudge /.test(rmenu) && /Mark 2 messages as read/.test(rmenu) && /won’t read them\. This can’t be undone\./.test(rmenu) && /Open conversation$/.test(rmenu), 'right-click: Nudge · Mark 2 messages as read, in the phone\'s words · Open conversation', rmenu);
await nw.press('#lw-menu button[data-i="1"]');
let gone = false;
for (let i = 0; i < 30 && !gone; i++) { gone = !(await floorJson()).needs.some((n) => n.agent === 'ops' && n.type === 'nudge'); if (!gone) await sleep(300); }
ok(gone, 'Mark as read takes the row off: the board read its mail');
await until(nw, `![...document.querySelectorAll('#listwin .lw-row')].some((x) => /Otto/.test(x.innerText))`, 'Otto gone from the window');
ok(true, 'and the window drops the row');
await nw.press('#listwin .lw-row.k-question .lw-press');
const pop = await attach((u) => /popout=1/.test(u) && /agent=writer/.test(u));
ok(!!pop, 'a press on the question\'s row opens its agent\'s chat in a window of its own');
await pop.close();

console.log('\nMeetings, a window of its own');
await floor.press('#meetings');
const mw = await attach(isList('meetings'));
await mw.resize(440, 640);
await until(mw, `document.querySelectorAll('#listwin .lw-mrow:not(.past)').length === 2`, 'two open meetings');
const mrows = await mw.evalJs(`JSON.stringify([...document.querySelectorAll('#listwin .lw-mrow:not(.past)')].map((r) => ({ text: r.innerText.replace(/\\s+/g, ' ').trim(), faces: r.querySelectorAll('.lw-stack').length, chips: [...r.querySelectorAll('.lw-chip')].map((c) => c.className), bell: !!r.querySelector('.lw-bell') })))`).then(JSON.parse);
const m1 = mrows.find((x) => /Fran, Ben and Dee/.test(x.text));
ok(!!m1 && m1.faces === 3 && /Meeting 1 · web-team/.test(m1.text) && /No window open/.test(m1.text), 'a meeting\'s row: its people as faces and title, its number and team, and that no window shows it', JSON.stringify(m1));
ok(m1?.chips.some((c) => /k-permission/.test(c)), 'a chip for the permission waiting in it', JSON.stringify(m1?.chips));
ok(m1?.bell, 'and a nudge bell, since two in it have mail');
ok(mrows.find((x) => /Ben · 2/.test(x.text))?.bell === false, 'a meeting with nothing waiting has no bell');
ok(/Earlier/i.test(await mw.evalJs(`document.getElementById('listwin').innerText`)), 'the separator and the Earlier list stand under it');
if (shots) await mw.shot(`${shots}/meetings-440.png`, null, { scale: 1, full: true });
const n0 = (await floorJson()).meetings.find((m) => m.id === 1)?.nudges ?? [];
await mw.press('#listwin [data-lw="mnudge"][data-id="1"]');
let n1 = n0;
for (let i = 0; i < 30; i++) { n1 = (await floorJson()).meetings.find((m) => m.id === 1)?.nudges ?? []; if (!n1.length) break; await sleep(300); }
ok(n0.length === 2 && n1.length === 0, 'the meeting\'s bell nudges everyone waiting in it, and opens nothing', `${JSON.stringify(n0)} → ${JSON.stringify(n1)}`);
ok((await targets()).filter((u) => /[?&]meeting=\d/.test(u)).length === 0, 'no room window opened by the bell');
await mw.press('#listwin [data-lw="meeting"][data-id="1"]');
const room = await attach((u) => /[?&]meeting=1\b/.test(u));
ok(!!room, 'a press on the meeting opens its room in a window');
await until(mw, `/Open in a window/.test(document.querySelector('#listwin [data-lw="meeting"][data-id="1"]')?.innerText ?? '')`, 'the row reading the window', 15000);
ok(true, 'and the row then says it is open in a window');
await mw.press('#listwin [data-lw="meeting"][data-id="1"]');
await sleep(800);
ok((await targets()).filter((u) => /[?&]meeting=1\b/.test(u)).length === 1, 'a second press brings that window over rather than opening another');
await room.close();
await sleep(2500); // the room's window gone, and the list window's record of it with it
// QA on #80: Resume on an Earlier row drawn from a poll before the meeting
// ran again would load `resume=1` into the running room. The board is read
// at the press: a running meeting opens without resume, an ended one with
// it, and in a browser the window opens before that read (Safari). A
// Resume button for each, pressed with window.open stubbed.
const resumeOf = async (id) => JSON.parse(await mw.evalJs(`(async () => {
  const seen = [];
  const realOpen = window.open;
  const fake = { closed: false, close() { seen.push('close'); this.closed = true; }, focus() {}, location: { set href(v) { seen.push('href:' + v.replace(location.pathname, '/')); } } };
  window.open = (url) => { seen.push('open:' + String(url).replace(location.pathname, '/')); return fake; };
  const b = document.createElement('button');
  b.type = 'button'; b.dataset.lw = 'resume'; b.dataset.id = '${id}'; b.hidden = true;
  document.getElementById('listwin').appendChild(b);
  try {
    b.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 200, clientY: 200 }));
    for (let i = 0; i < 40 && !seen.some((x) => /^href:|^close$/.test(x)); i++) await new Promise((r) => setTimeout(r, 100));
  } finally { window.open = realOpen; b.remove(); fake.closed = true; }
  return JSON.stringify(seen);
})()`));
const live = await resumeOf(1);
// Raised (the blank closed) when this browser still counts the room as open,
// or the blank sent to it: never resume=1.
ok(live[0] === 'open:about:blank' && live.length > 1 && live.slice(1).every((x) => !/resume=1/.test(x)) && live.slice(1).some((x) => /meeting=1$|^close$/.test(x)), 'Resume pressed for a meeting that is running (a stale row) raises or opens it, never with resume=1, the window opened first', JSON.stringify(live));
const ended = await resumeOf(987);
ok(ended[0] === 'open:about:blank' && /^href:\/\?meeting=987&resume=1$/.test(ended[1] ?? ''), 'and for a meeting that is not running, it resumes it', JSON.stringify(ended));

// OR-168 (QA's J8): a press in a tab that did not open the list. The window
// opens blank before the lock is read (Safari, above); the lock says the
// list is held, by the Needs you window the first tab opened, so the blank
// one is closed and the holder asked over. A real press, so a real window.
console.log('\nthe list held by another window');
await nw.evalJs(`(() => {
  window.__lwAsked = [];
  window.__lwFocus = 0;
  window.__lwBc = new BroadcastChannel('orch.popouts');
  window.__lwBc.onmessage = (e) => { if (e.data?.t === 'list-raise') window.__lwAsked.push(e.data.kind); };
  const focus = window.focus.bind(window);
  window.focus = () => { window.__lwFocus++; return focus(); };
  return 1;
})()`);
const floor2 = await open({ base: `${hop}/?floor=web-team`, view: 'floor' });
await floor2.resize(1300, 800);
await until(floor2, `!document.getElementById('needs-btn').classList.contains('grey')`, 'the second tab\'s head drawn');
const before = await targets();
await floor2.press('#needs-btn');
let asked = { asked: [], focus: 0 };
for (let i = 0; i < 40 && !asked.asked.length; i++) { await sleep(100); asked = JSON.parse(await nw.evalJs(`JSON.stringify({ asked: window.__lwAsked, focus: window.__lwFocus })`)); }
await sleep(800);
const now = await targets();
const blanks = (list) => list.filter((u) => /^about:blank/.test(u)).length;
ok(now.length === before.length && blanks(now) === blanks(before) && now.filter(isList('needs')).length === 1,
  'Needs you pressed in a second tab while a window holds the list: no blank window is left open, and no second list', `${before.length} windows, ${blanks(before)} blank → ${now.length}, ${blanks(now)} blank`);
ok(asked.asked.length === 1 && asked.asked[0] === 'needs' && asked.focus === 1, 'and the window that holds it is asked over, once', JSON.stringify(asked));
await nw.evalJs(`(() => { window.__lwBc.close(); return 1; })()`);
await floor2.close();

console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} of ${total}`}`);
process.exit(fails ? 1 : 0);
