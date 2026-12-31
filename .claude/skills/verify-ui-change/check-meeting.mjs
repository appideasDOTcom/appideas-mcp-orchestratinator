#!/usr/bin/env node
/**
 * A meeting room (issue #44), driven end to end on a throwaway server with
 * seed-meeting.mjs's floor and host: create from the selection toolbar, one
 * transcript labelled by desk, who hears a message, a refusal said per desk,
 * a participant's prompt answered in the room, Add and Remove, "Bring back"
 * from the floor, a reload, End, the Recent list, Resume with a reopen and a
 * skip, and closing the window.
 *
 *   run-check-meeting.sh <dir>       # the whole fixture; see there
 *
 * Every assertion reads the page or what the host was handed (work.jsonl,
 * one JSON line per item), never the room's own idea of what it sent.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { open, attach, targets } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8941';
const shots = process.argv[3] ?? '/tmp';
const WORK = process.argv[4];
const CTL = process.argv[5];
const KEY = 'k';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The room's silence clock (SENDING_GRACE_MS in src/ui/floor.js).
const SENDING_GRACE_S = 30;

let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => {
  total++;
  console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`);
  if (!cond) fails++;
};
// A step that throws ends the check with a ✗ row naming it and the FAIL
// verdict, where it used to die with no verdict (QA, PR #55 Info 4; the
// same lines are in check-select.mjs and check-chat-controls.mjs).
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const work = () => readFileSync(WORK, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const workSince = (n) => work().slice(n);
const isMeeting = (u) => u.includes('meeting=');

// The Meetings window (0.17.7) holds what was the Recent meeting rooms
// dialog, as "Earlier": opened by a real press on the floor's Meetings, one
// window however often it is pressed, and its Resume opens the room.
let meetingsWin = null;
const openMeetingsWin = async (floor) => {
  if (meetingsWin) { try { await meetingsWin.evalJs('1'); } catch { meetingsWin = null; } }
  if (!meetingsWin) { await floor.press('[data-act="meetings"]'); meetingsWin = await attach((u) => /[?&]meetings=1/.test(u)); }
  return meetingsWin;
};
const pastRowOf = (id) => `[...document.querySelectorAll('.lw-mrow.past')].find((r) => r.querySelector('[data-id="${id}"]'))`;
const text = (page, sel) => page.evalJs(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? null`);
const parts = (page) => page.evalJs(`JSON.stringify([...document.querySelectorAll('.m-part')].map((n) => n.dataset.forAgent))`).then(JSON.parse);
// A desk the room has just let go is free to be taken in again. The floor's
// window is handed its lock as the room releases it and gives it straight
// back (watchOut, src/ui/floor.js), and until it has, Add is refused: "in a
// window already". A person's next click comes long after that. The check's
// came about 8 ms after, and with the Remove and the Add made in one task it
// is refused every time (measured in 0.20.7's release round).
const lockFree = async (page, agent) => {
  for (let i = 0; i < 40; i++) {
    if (await page.evalJs(`navigator.locks.query().then((q) => ![...q.held, ...q.pending].some((l) => l.name.endsWith('|${agent}')))`)) return true;
    await sleep(20);
  }
  return false;
};
const say = async (page, words) => {
  await page.evalJs(`(() => { const t = document.querySelector('#p-text'); t.value = ${JSON.stringify(words)}; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await page.click('#floor-panel [data-act="send"]');
};
const msgNode = (page, words) => page.evalJs(`(() => {
  const n = [...document.querySelectorAll('#p-turns .m-msg')].find((x) => x.querySelector('.t-body')?.textContent === ${JSON.stringify(words)});
  return n ? JSON.stringify({ who: n.querySelector('.t-who').textContent, delivs: [...n.querySelectorAll('.m-deliv')].map((d) => d.textContent), pending: n.classList.contains('t-pending') }) : 'null';
})()`).then(JSON.parse);
const floorPanel = (page) => page.evalJs(`JSON.stringify({
  agent: document.querySelector('#floor-panel')?.dataset.agent ?? null,
  composer: !!document.querySelector('#floor-panel #p-text'),
  back: document.querySelector('#floor-panel [data-act="bring-back"]')?.textContent ?? null,
  why: document.querySelector('#floor-panel .p-out-why')?.textContent ?? null,
})`).then(JSON.parse);
const openOnFloor = async (page, agent) => {
  await page.click(`#floor-rooms .desk[data-agent="${agent}"] .deskHit`);
  await page.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === ${JSON.stringify(agent)}`);
};

const floor = await open({ base, view: 'floor', floor: 'lab' });
await floor.resize(1500, 1000);
const totalsBefore = await text(floor, '#floor-totals');

console.log('\ncreate, from the selection toolbar');
await floor.click('svg.room[data-channel="lab"] [data-act="select-room"]');
await floor.waitFor(`!!document.querySelector('svg.room.selecting')`);
const chip = () => floor.evalJs(`JSON.stringify((() => { const g = document.querySelector('svg.room.selecting [data-act="sel-meeting"]'); return g && { text: g.querySelector('text').textContent, disabled: g.getAttribute('aria-disabled') }; })())`).then(JSON.parse);
let c = await chip();
ok(c && c.disabled === 'true' && c.text === 'Meeting room', 'beside Nudge / Mark read / Hide: Meeting room, off with nothing checked', JSON.stringify(c));
await floor.click('svg.room.selecting .desk[data-agent="bo"] .deskHit');
await sleep(200);
ok((await chip()).disabled === 'true', 'and off with one desk checked: a meeting of one is a popout');
for (const a of ['cy', 'dee']) { await floor.click(`svg.room.selecting .desk[data-agent="${a}"] .deskHit`); await sleep(200); }
c = await chip();
ok(c.disabled === 'false' && c.text === 'Meeting room · 3', 'three checked: "Meeting room · 3"', JSON.stringify(c));
let w0 = work().length;
await floor.press('svg.room.selecting [data-act="sel-meeting"]');
let m = await attach(isMeeting);
await m.resize(760, 980);
await m.waitFor(`document.querySelectorAll('.m-part').length === 3`, { timeout: 12000 });
ok(JSON.stringify(await parts(m)) === '["bo","cy","dee"]', 'one window, with the three checked desks in it');
ok(/[?&]meeting=\d+$/.test(await m.evalJs('location.search')), 'and an address naming the room the board recorded', await m.evalJs('location.search'));
const roomId = Number(new URLSearchParams(await m.evalJs('location.search')).get('meeting'));
ok(await m.evalJs(`getComputedStyle(document.querySelector('.topbar')).display === 'none' && getComputedStyle(document.querySelector('#floor-rooms')).display === 'none'`),
  'no top bar and no rooms in it');
ok(!/old answer|old question/.test(await text(m, '#p-turns')), 'the transcript starts now: nothing a desk said before it joined');
// Jira OR-231, part 1 (costmo's screenshots, 2026-12-29): End meeting on two lines at 750px, and at 470px the lead's
// button over the title. A long team name and a lead with a long name are put on the header as the page draws them
// (the name's words and the lead's face; a real lead would type its notices into the desks this check counts), read
// at three widths, and put back.
{
  const TEAM = 'APPideas Orchestratinator Release Team';
  const teamTitle = await m.evalJs(`document.querySelector('.m-head .p-id > :nth-child(2)')?.title ?? null`);
  ok(teamTitle === 'lab' && await text(m, '.m-head .p-id > :nth-child(2)') === 'lab', 'the header names the room\'s team, and carries the name whole as its hover', String(teamTitle));
  const head = () => m.evalJs(`JSON.stringify((() => {
    const h = document.querySelector('.m-head'); const hr = h.getBoundingClientRect();
    const it = [['title', '.p-id .p-persona-read'], ['team', '.p-id > :nth-child(2)'], ['lead', '.m-leadslot'], ['add', '.m-add'], ['end', '[data-act="m-end"]']].map(([n, q]) => { const e = h.querySelector(q); const r = e.getBoundingClientRect(); return { n, l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, cut: e.scrollWidth > e.clientWidth + 1 }; });
    const over = []; for (let i = 0; i < it.length; i++) for (let j = i + 1; j < it.length; j++) if (it[i].r > it[j].l + 0.5 && it[j].r > it[i].l + 0.5 && it[i].b > it[j].t + 0.5 && it[j].b > it[i].t + 0.5) over.push(it[i].n + '/' + it[j].n);
    const end = h.querySelector('[data-act="m-end"]'); const one = document.createElement('button'); one.className = 'btn'; one.textContent = 'End'; one.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap'; h.appendChild(one); const oneH = one.getBoundingClientRect().height; one.remove();
    const name = h.querySelector('.m-lead-name');
    return { w: innerWidth, h: Math.round(hr.height), over, out: it.filter((x) => x.l < hr.left - 0.5 || x.r > hr.right + 0.5).map((x) => x.n), endH: end.getBoundingClientRect().height, oneH, endCut: end.scrollWidth > end.clientWidth + 1,
      team: Math.round(it[1].w), teamCut: it[1].cut, add: Math.round(it[3].w), lead: Math.round(it[2].w), leadCut: !!name && name.scrollWidth > name.clientWidth + 1, title: Math.round(it[0].w), titleCut: it[0].cut };
  })())`).then(JSON.parse);
  const kept = await m.evalJs(`(() => { const f = document.querySelector('.m-leadslot .m-lead-face'); const k = JSON.stringify([f.className, f.innerHTML]);
    f.className = 'm-lead-face on'; f.innerHTML = '<svg class="m-lead-flag" viewBox="0 0 16 16"></svg><span class="m-lead-name">Orchestratinator Desktop Dev</span>';
    document.querySelector('.m-head .p-id > :nth-child(2)').textContent = ${JSON.stringify(TEAM)}; return k; })()`);
  const at = {};
  for (const w of [1200, 760, 440]) { await m.resize(w, 980); await sleep(150); at[w] = await head(); }
  const wide = at[1200];
  for (const w of [440, 760, 1200]) {
    ok(at[w].endH <= at[w].oneH + 0.5 && !at[w].endCut, `at ${w}px End meeting is one line high, and whole`, JSON.stringify(at[w]));
    ok(!at[w].over.length && !at[w].out.length && at[w].h === wide.h && !at[w].titleCut, `at ${w}px nothing in the header overlaps or leaves it, and it is one row, the height it is at 1200px`, JSON.stringify(at[w]));
  }
  ok(!wide.teamCut && at[760].teamCut && at[760].team > 0 && at[760].add === wide.add && at[760].lead === wide.lead,
    'what gives way first is the team\'s name, cut with "…": at 760px it is cut, and Add a desk and the lead are as wide as at 1200px', JSON.stringify([wide, at[760]]));
  ok(at[440].add < wide.add && at[440].lead < wide.lead && at[440].leadCut && at[440].title === wide.title,
    'at 440px Add a desk has narrowed and the lead\'s name is cut further, with "Meeting room" still whole', JSON.stringify([wide, at[440]]));
  ok(at[440].team >= 30 && at[440].teamCut, 'and the team\'s name is still there to hover, cut with "…", not gone', JSON.stringify(at[440]));
  await m.evalJs(`(() => { const [c, h] = ${kept}; const f = document.querySelector('.m-leadslot .m-lead-face'); f.className = c; f.innerHTML = h; document.querySelector('.m-head .p-id > :nth-child(2)').textContent = 'lab'; return 1; })()`);
  await m.resize(760, 980);
  await sleep(150);
}
ok(await m.evalJs(`document.querySelector('#p-text').title`) === 'Enter sends, Shift+Enter for a new line.\nStart with @name for some.' && await m.evalJs(`document.querySelector('#p-text').placeholder`) === 'Message everyone…',
  'the message box reads "Message everyone…", and how to send and how to narrow are its hover (OR-231)', JSON.stringify([await m.evalJs(`document.querySelector('#p-text').placeholder`), await m.evalJs(`document.querySelector('#p-text').title`)]));
// Since 2026-11-19 each desk is sent the room's notice as it enters
// (roomNoticeText); that is the only thing opening may type.
const opened = workSince(w0);
const notices = opened.filter((w) => w.kind === 'chat' && /^<meeting-room>/.test(w.payload?.text ?? ''));
ok(opened.length === notices.length && JSON.stringify(notices.map((w) => w.agent).sort()) === '["bo","cy","dee"]',
  'opening the room typed nothing but the room\'s notice, once to each desk', JSON.stringify(opened.map((w) => [w.kind, w.agent, String(w.payload?.text ?? '').slice(0, 30)])));

// Opening the room is an action sent, so the selection closes itself
// (costmo, 2026-11-14) and nothing is left on the room: every desk was reached.
await floor.waitFor(`!document.querySelector('svg.room.selecting')`, { timeout: 3000 })
  .then(() => ok(true, 'the floor\'s room stopped selecting by itself when the window opened'), (e) => ok(false, 'the floor\'s room stopped selecting by itself when the window opened', e.message));
ok(await floor.evalJs(`!document.querySelector('svg.room .missBar') && document.querySelector('svg.room[data-channel="lab"] [data-act="select-room"]')?.textContent.startsWith('select desks')`),
  'with select desks back on its header and no line left on it');

console.log('\nthe floor while the desks are in it');
await openOnFloor(floor, 'bo');
let fp = await floorPanel(floor);
ok(!fp.composer && fp.back === 'Bring back from the meeting room' && /meeting room/.test(fp.why ?? ''), 'the floor panel for a participant: no composer, and the way back', JSON.stringify(fp));
ok(await floor.evalJs(`!!document.querySelector('#floor-rooms .desk[data-agent="bo"]')`), 'the desk stays drawn on the floor');
ok((await text(floor, '#floor-totals')) === totalsBefore, 'and the floor\'s counts are as they were', `${totalsBefore} → ${await text(floor, '#floor-totals')}`);

console.log('\none message, everyone, delivered desk by desk');
w0 = work().length;
await say(m, 'hello room');
const delivText = `[...document.querySelectorAll('#p-turns .m-msg .m-deliv')].map((n) => n.textContent).join('|')`;
ok(await m.waitFor(`/Cy queued — the desk is working/.test(${delivText})`, { timeout: 3000, every: 50 }).then(() => true, () => false),
  "while Cy's window holds it, Cy's line says so: queued — the desk is working");
await m.waitFor(`[...document.querySelectorAll('#p-turns .t-assistant')].length >= 3`, { timeout: 10000 }).catch(() => {});
let msg = await msgNode(m, 'hello room');
ok(msg && /you → everyone \(Bo, Cy, Dee\)/i.test(msg.who), 'the message says who it went to', JSON.stringify(msg));
ok(msg && msg.delivs.join('|') === 'Bo delivered|Cy delivered|Dee delivered' && !msg.pending, 'each desk delivered, on its own line', JSON.stringify(msg?.delivs));
ok(await m.evalJs(`[...document.querySelectorAll('#p-turns .m-msg')].length === 1`), 'drawn once, though three desks recorded it');
// OR-214: what this person sent stands on the right of the room's chat, an agent's reply on the left.
const sides = await m.evalJs(`(() => { const box = document.querySelector('#p-turns').getBoundingClientRect(); const at = (n) => { const r = n.getBoundingClientRect(); return { l: Math.round(r.left - box.left), r: Math.round(box.right - r.right) }; }; return JSON.stringify({ mine: at(document.querySelector('#p-turns .m-msg')), theirs: at(document.querySelector('#p-turns .t-assistant')) }); })()`).then(JSON.parse);
ok(sides.mine.r < sides.mine.l && sides.mine.l > 40, "the room's own message stands on the right", JSON.stringify(sides.mine));
ok(sides.theirs.l <= sides.theirs.r && sides.theirs.l < 40, "and a desk's reply on the left", JSON.stringify(sides.theirs));
const heard = await m.evalJs(`JSON.stringify([...document.querySelectorAll('#p-turns .t-assistant')].map((n) => [n.querySelector('.t-who').childNodes[0].textContent, n.querySelector('.t-body').textContent]))`).then(JSON.parse);
ok(['Bo', 'Cy', 'Dee'].every((p) => heard.some(([who, body]) => who === p && body === `${p.toLowerCase()} heard: hello room`)), 'every reply comes back, labelled with its desk', JSON.stringify(heard));
// A participant's box, clicked outside its buttons, chooses whose parts of
// the transcript are shown (costmo, 2026-11-14), by the To chips' rule since
// 0.16.3: with everyone shown a click is a solo (meetingShowClick).
const rows = () => m.evalJs(`JSON.stringify([...document.querySelectorAll('#p-turns > [data-key]')].map((n) => ({ key: n.dataset.key, by: n.dataset.saidBy ?? null, to: [...n.querySelectorAll('.m-deliv b')].map((b) => b.textContent), body: n.querySelector('.t-body')?.textContent ?? n.textContent })))`).then(JSON.parse);
const keys = (list) => JSON.stringify(list.map((r) => r.key));
const boxOf = (a) => m.evalJs(`(() => { const n = document.querySelector('.m-part[data-for-agent="${a}"]'); return JSON.stringify({ off: n.classList.contains('m-off'), shown: n.dataset.shown, word: n.querySelector('.m-off-word')?.textContent ?? null, title: n.title, focused: document.activeElement === n }); })()`).then(JSON.parse);
const boxClick = (a) => m.click(`.m-part[data-for-agent="${a}"] .m-row-name b`);
const offBoxes = () => m.evalJs(`JSON.stringify([...document.querySelectorAll('.m-part.m-off')].map((n) => n.dataset.forAgent))`).then(JSON.parse);
// Every desk but `a` shown, `a` hidden, from a room with everyone shown: the
// first click on another is its solo, and each click after adds one.
const hideOnly = async (a) => { for (const x of await parts(m)) if (x !== a) await boxClick(x); };
console.log('\none conversation shown, and everyone again');
const first = await rows();
await boxClick('cy');
const soloed = await rows();
ok(JSON.stringify(await offBoxes()) === '["bo","dee"]' && !soloed.some((r) => r.by === 'bo' || r.by === 'dee') && soloed.some((r) => r.by === 'cy'),
  'with everyone shown, a click on Cy\'s box shows only Cy\'s part: Bo\'s and Dee\'s boxes go off, not Cy\'s', `${JSON.stringify(await offBoxes())} · ${keys(soloed)}`);
await boxClick('cy');
ok(keys(await rows()) === keys(first) && first.length >= 4 && !(await offBoxes()).length, 'and a click on the only box shown shows everyone again: the transcript it was, row for row', `${keys(first)} → ${keys(await rows())}`);
await boxClick('bo');
await boxClick('dee');
await boxClick('cy');
ok(!(await offBoxes()).length, 'solo Bo, then Dee, then Cy: each click after the solo adds one, and the last is everyone', JSON.stringify(await offBoxes()));
const sent = workSince(w0).filter((x) => x.kind === 'chat');
ok(sent.length === 3 && new Set(sent.map((x) => x.agent)).size === 3 && sent.every((x) => x.payload.text === 'hello room'), 'one chat per desk reached the host, the words as typed', JSON.stringify(sent.map((x) => x.agent)));
ok(await m.evalJs(`document.querySelector('#p-text').value === ''`), 'the box is empty after the send');
await m.shot(`${shots}/meeting-sent.png`, null, { scale: 1 });

console.log('\na nudge needed, and given');
const pills = (agent) => m.evalJs(`JSON.stringify([...document.querySelectorAll('.m-part[data-for-agent="${agent}"] .m-pill')].map((n) => n.textContent.trim()))`).then(JSON.parse);
ok(JSON.stringify(await pills('bo')) === '["✉ 2"]' && JSON.stringify(await pills('cy')) === '["✉ 1"]' && JSON.stringify(await pills('dee')) === '[]',
  'each participant carries its unread count, as its desk does', JSON.stringify([await pills('bo'), await pills('cy'), await pills('dee')]));
const tops = await m.evalJs(`JSON.stringify(['bo', 'cy', 'dee'].map((a) => [
  getComputedStyle(document.querySelector('.m-part[data-for-agent="' + a + '"]')).borderTopColor,
  getComputedStyle(document.querySelector('.m-to [data-agent="' + a + '"]')).borderTopColor]))`).then(JSON.parse);
ok(JSON.stringify(tops) === JSON.stringify([['rgb(217, 164, 65)', 'rgb(217, 164, 65)'], ['rgb(177, 88, 58)', 'rgb(177, 88, 58)'], ['rgb(90, 65, 48)', 'rgb(90, 65, 48)']]),
  "each participant's box and To chip carry its hair across the top; one with none set carries the default", JSON.stringify(tops));
const nudgeLabel = () => m.evalJs(`document.querySelector('[data-act="m-nudge-all"]').textContent`);
ok(await nudgeLabel() === 'Nudge all (3)', 'the Nudge button says a nudge is needed, and how much is waiting', await nudgeLabel());
// Jira OR-231, part 4: one agent may be named, two or more are a number. The chips are the page's own, and send nothing.
const boxSays = () => m.evalJs(`document.querySelector('#p-text').placeholder`);
{
  await m.click('.m-to [data-act="m-to"][data-agent="bo"]');
  ok(await nudgeLabel() === 'Nudge Bo (2)' && await boxSays() === 'Message Bo…' && await text(m, '.p-hint') === '', 'narrowed to Bo: "Nudge Bo (2)" and "Message Bo…", and nothing under the box', JSON.stringify([await nudgeLabel(), await boxSays(), await text(m, '.p-hint')]));
  await m.click('.m-to [data-act="m-to"][data-agent="cy"]');
  const b = await m.evalJs(`JSON.stringify((() => { const n = document.querySelector('[data-act="m-nudge-all"]'); return { text: n.textContent, disabled: n.disabled, title: n.title }; })())`).then(JSON.parse);
  ok(b.text === 'Nudge 2' && !b.disabled && await boxSays() === 'Message 2 agents…' && await text(m, '.p-hint') === '',
    'narrowed to Bo and Cy, both with mail: "Nudge 2", the agents a press will nudge and not the three messages, "Message 2 agents…", and nothing under the box', JSON.stringify([b.text, b.disabled, await boxSays(), await text(m, '.p-hint')]));
  ok(/^Bo: 2 unread messages$/m.test(b.title) && /^Cy: 1 unread message$/m.test(b.title), 'and its hover names each and what waits for it', b.title);
  await m.click('.m-to [data-act="m-to-all"]');
  ok(await nudgeLabel() === 'Nudge all (3)' && await boxSays() === 'Message everyone…', 'everyone again: "Nudge all (3)", the count of what waits, as it was', JSON.stringify([await nudgeLabel(), await boxSays()]));
}
w0 = work().length;
await m.click('.m-part[data-for-agent="cy"] [data-act="m-nudge"]');
await sleep(1500);
ok(JSON.stringify(workSince(w0).filter((x) => x.kind === 'chat').map((x) => [x.agent, x.payload.text])) === '[["cy","nudge"]]', "Cy's bell nudges Cy alone");
await m.waitFor(`(() => { const n = [...document.querySelectorAll('#p-turns .m-msg')].find((x) => x.querySelector('.t-body')?.textContent === 'nudge'); return n && /delivered/.test(n.textContent); })()`, { timeout: 8000 }).catch(() => {});
msg = await msgNode(m, 'nudge');
ok(msg && /you → Cy$/.test(msg.who.trim()) && msg.delivs.join('|') === 'Cy delivered', 'and the room shows it, delivered', JSON.stringify(msg));
await m.click('.m-part[data-for-agent="bo"] [data-act="m-pill"]');
await m.waitFor(`document.querySelector('#dlg')?.open && !!document.querySelector('#dlg [data-do="advance"]')`, { timeout: 6000 }).catch(() => {});
ok(await m.evalJs(`!!document.querySelector('#dlg [data-do="nudge"]') && !!document.querySelector('#dlg [data-do="advance"]')`),
  "Bo's ✉ opens the floor's own backlog dialog, here: Nudge agent, Mark all read");
await m.click('#dlg [data-do="advance"]');
await m.waitFor(`!document.querySelector('.m-part[data-for-agent="bo"] .m-pill')`, { timeout: 8000 }).catch(() => {});
ok(JSON.stringify(await pills('bo')) === '[]', "Mark all read clears Bo's count in the room");
ok(await nudgeLabel() === 'Nudge all (1)', 'and the Nudge button follows', await nudgeLabel());
// Nudge all goes to the desks with something waiting, and to no others
// (costmo, 2026-11-16): Cy has one unread message, Bo and Dee have none.
w0 = work().length;
await m.click('[data-act="m-nudge-all"]');
await sleep(2000);
ok(JSON.stringify(workSince(w0).filter((x) => x.kind === 'chat').map((x) => [x.agent, x.payload.text])) === '[["cy","nudge"]]', 'Nudge all types the word into the one desk with something waiting, and leaves the other two alone', JSON.stringify(workSince(w0).map((x) => [x.kind, x.agent])));
const nudges = await m.evalJs(`[...document.querySelectorAll('#p-turns .m-msg')].filter((x) => x.querySelector('.t-body')?.textContent === 'nudge').length`);
ok(nudges === 2, 'as one message in the transcript', String(nudges));
msg = await m.evalJs(`JSON.stringify((() => { const all = [...document.querySelectorAll('#p-turns .m-msg')].filter((x) => x.querySelector('.t-body')?.textContent === 'nudge'); const n = all.at(-1); return n ? { who: n.querySelector('.t-who')?.textContent ?? '', delivs: [...n.querySelectorAll('.m-deliv')].map((d) => d.textContent.trim()) } : null; })())`).then(JSON.parse);
ok(msg && /you → Cy$/.test(msg.who.trim()) && msg.delivs.length === 1 && /^Cy /.test(msg.delivs[0]), 'which names who it went to: Cy alone', JSON.stringify(msg));
// With nothing waiting for anybody it cannot be pressed, and says why.
await m.click('.m-part[data-for-agent="cy"] [data-act="m-pill"]');
await m.waitFor(`document.querySelector('#dlg')?.open && !!document.querySelector('#dlg [data-do="advance"]')`, { timeout: 6000 }).catch(() => {});
await m.click('#dlg [data-do="advance"]');
await m.waitFor(`!document.querySelector('.m-part[data-for-agent="cy"] .m-pill')`, { timeout: 8000 }).catch(() => {});
const idle = await m.evalJs(`JSON.stringify((() => { const b = document.querySelector('[data-act="m-nudge-all"]'); return { text: b.textContent, disabled: b.disabled, title: b.title, lit: b.classList.contains('waiting') }; })())`).then(JSON.parse);
ok(idle.text === 'Nudge all' && idle.disabled === true && idle.lit === false && /^Nobody chosen has anything waiting on the board/.test(idle.title), 'with nothing waiting for anybody the button reads Nudge all, with no count, and is dimmed with the reason', JSON.stringify(idle));
w0 = work().length;
await m.click('[data-act="m-nudge-all"]');
await sleep(1200);
ok(workSince(w0).length === 0, 'and a click sent to it nudges nobody');
w0 = work().length;
await m.click('.m-part[data-for-agent="dee"] [data-act="m-nudge"]');
await sleep(1500);
ok(JSON.stringify(workSince(w0).filter((x) => x.kind === 'chat').map((x) => [x.agent, x.payload.text])) === '[["dee","nudge"]]', "a desk's own bell still nudges that desk on purpose, with nothing waiting for it");

console.log('\na click on a name in the To row');
// costmo, 2026-11-14: with everyone lit a name is a solo; the only lit name
// gives everyone back; between the two a name is a toggle.
const lit = () => m.evalJs(`JSON.stringify([...document.querySelectorAll('.m-to .m-to-one.on')].map((b) => b.dataset.agent))`);
const allOn = () => m.evalJs(`document.querySelector('.m-to [data-act="m-to-all"]').classList.contains('on')`);
const tip = (a) => m.evalJs(`document.querySelector('.m-to .m-to-one[data-agent="${a}"]').title`);
const chipClick = (a) => m.click(`.m-to [data-act="m-to"][data-agent="${a}"]`);
ok(await lit() === '["bo","cy","dee"]' && await allOn(), 'the room starts with every name lit', await lit());
ok(await tip('cy') === 'Only Cy hears your messages', 'and a name says on hover that a click makes it the only one', await tip('cy'));
await chipClick('cy');
ok(await lit() === '["cy"]' && !(await allOn()), 'with everyone lit, a click on Cy leaves Cy alone lit — not everyone but Cy', await lit());
ok(await text(m, '.p-hint') === '' && await boxSays() === 'Message Cy…', 'the box says "Message Cy…", and the line under it says nothing: the chips show who hears it', JSON.stringify([await boxSays(), await text(m, '.p-hint')]));
ok(await tip('cy') === 'Everyone hears your messages' && await tip('dee') === 'Dee hears your messages too', 'the lit name now offers everyone, the others offer to join', `${await tip('cy')} | ${await tip('dee')}`);
await chipClick('cy');
ok(await lit() === '["bo","cy","dee"]' && await allOn(), 'a click on the only lit name gives everyone back', await lit());
await chipClick('cy');
await chipClick('dee');
ok(await lit() === '["cy","dee"]', 'with one lit, a click on another adds it', await lit());
{
  const b = await m.evalJs(`JSON.stringify((() => { const n = document.querySelector('[data-act="m-nudge-all"]'); return { text: n.textContent, disabled: n.disabled }; })())`).then(JSON.parse);
  ok(b.text === 'Nudge' && b.disabled && await boxSays() === 'Message 2 agents…' && await text(m, '.p-hint') === '', 'several chosen and nothing waiting for them: "Nudge", dimmed, with no name on it or under the box', JSON.stringify([b, await boxSays(), await text(m, '.p-hint')]));
}
ok(await tip('dee') === 'Leave Dee out of your messages', 'and with some lit a lit name offers to step out', await tip('dee'));
await chipClick('dee');
ok(await lit() === '["cy"]', 'with some lit and not all, a click on a lit name takes it out', await lit());
await chipClick('dee');
await chipClick('bo');
ok(await lit() === '["bo","cy","dee"]' && await allOn(), 'and adding the last one is everyone again', await lit());

console.log('\nnarrowed to one desk, and it stays narrowed after a send');
await chipClick('bo');
ok(await lit() === '["bo"]', 'one click on Bo, with everyone lit, narrows to Bo', await lit());
ok(await boxSays() === 'Message Bo…' && await text(m, '.p-hint') === '', 'the box says who hears it, and nothing is under it', JSON.stringify([await boxSays(), await text(m, '.p-hint')]));
w0 = work().length;
await say(m, 'just for bo');
await m.waitFor(`[...document.querySelectorAll('#p-turns .t-body')].some((n) => n.textContent === 'bo heard: just for bo')`, { timeout: 8000 }).catch(() => {});
msg = await msgNode(m, 'just for bo');
ok(msg && /you → Bo$/i.test(msg.who.trim()) && msg.delivs.join('|') === 'Bo delivered', 'the transcript shows it went to Bo only', JSON.stringify(msg));
await sleep(1500);
ok(JSON.stringify(workSince(w0).filter((x) => x.kind === 'chat').map((x) => x.agent)) === '["bo"]', 'and only Bo\'s host was handed it');
// costmo, 2026-11-14: a send keeps the choice. It used to go back to everyone.
ok(await lit() === '["bo"]' && !(await allOn()), 'after the send, Bo is still the only name lit — the choice is not put back to everyone', await lit());
ok(await boxSays() === 'Message Bo…' && await text(m, '.p-hint') === '', 'and the box still says so, empty', JSON.stringify([await boxSays(), await text(m, '.p-hint')]));
w0 = work().length;
await say(m, 'bo again');
await m.waitFor(`[...document.querySelectorAll('#p-turns .t-body')].some((n) => n.textContent === 'bo heard: bo again')`, { timeout: 8000 }).catch(() => {});
msg = await msgNode(m, 'bo again');
ok(msg && /you → Bo$/i.test(msg.who.trim()) && msg.delivs.join('|') === 'Bo delivered', 'so the next message goes to Bo only, with nothing clicked', JSON.stringify(msg));
await sleep(1500);
ok(JSON.stringify(workSince(w0).filter((x) => x.kind === 'chat').map((x) => x.agent)) === '["bo"]', 'and only Bo\'s host was handed that one too');
w0 = work().length;
await say(m, '@cy only cy, by name');
await m.waitFor(`[...document.querySelectorAll('#p-turns .t-body')].some((n) => n.textContent === 'cy heard: only cy, by name')`, { timeout: 8000 }).catch(() => {});
await sleep(1500);
ok(JSON.stringify(workSince(w0).filter((x) => x.kind === 'chat').map((x) => x.agent)) === '["cy"]', 'a name at the start of the box still outranks the chips for its one message');
ok(await lit() === '["bo"]', 'and leaves the chips as they were: Bo', await lit());
await m.click('.m-to [data-act="m-to-all"]');
ok(await lit() === '["bo","cy","dee"]' && await allOn(), 'the everyone chip puts it back to everyone', await lit());

console.log('\nin line, and narrowed by name');
writeFileSync(CTL, JSON.stringify({ slow: { bo: 4000 } }));
await say(m, 'line up');
ok(await m.waitFor(`/Dee in line — \\d+ desks? ahead on testbox/.test(${delivText})`, { timeout: 3000, every: 50 }).then(() => true, () => false),
  'a desk behind another on its host says so: in line — N ahead, and no silence clock runs on it');
await m.waitFor(`(() => { const n = [...document.querySelectorAll('#p-turns .m-msg')].find((x) => x.querySelector('.t-body')?.textContent === 'line up'); return n && n.querySelectorAll('.m-deliv.ok').length === 3; })()`, { timeout: 12000 }).catch(() => {});
ok((await msgNode(m, 'line up'))?.delivs.every((d) => /delivered$/.test(d)), 'and each is delivered when its turn comes');
writeFileSync(CTL, '{}');
await m.evalJs(`(() => { const t = document.querySelector('#p-text'); t.value = '@bo hi'; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
ok(await text(m, '.p-hint') === 'Only Bo hears this', 'names at the start of the box narrow it, and the line under it says so', await text(m, '.p-hint'));
await m.evalJs(`(() => { const t = document.querySelector('#p-text'); t.value = '@cy @dee hi'; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
ok(await text(m, '.p-hint') === 'Only 2 hear this', 'two names are a number', await text(m, '.p-hint'));
await m.evalJs(`(() => { const t = document.querySelector('#p-text'); t.value = '@zed hi'; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
ok(await text(m, '.p-hint') === 'Nobody here is called @zed', 'and a name nobody has is said', await text(m, '.p-hint'));
w0 = work().length;
await say(m, '@cy, @Dee  just you two');
await m.waitFor(`(() => { const n = [...document.querySelectorAll('#p-turns .m-msg')].find((x) => x.querySelector('.t-body')?.textContent === 'just you two'); return n && n.querySelectorAll('.m-deliv.ok').length === 2; })()`, { timeout: 8000 }).catch(() => {});
msg = await msgNode(m, 'just you two');
ok(msg && /you → Cy, Dee$/.test(msg.who.trim()), '"@cy, @Dee …" goes to Cy and Dee (an id or a name, any case)', JSON.stringify(msg));
ok(JSON.stringify(workSince(w0).filter((x) => x.kind === 'chat').map((x) => [x.agent, x.payload.text]).sort()) === '[["cy","just you two"],["dee","just you two"]]',
  'and they receive the words without the names');
w0 = work().length;
await say(m, '@zed hello');
await sleep(800);
ok(await m.evalJs(`document.querySelector('#p-text').value`) === '@zed hello' && !workSince(w0).length, 'a name that is nobody in the room sends nothing, and the words stay in the box');
await m.evalJs(`(() => { const t = document.querySelector('#p-text'); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);

console.log('\na desk that cannot take it is said, never skipped');
const addable = await m.evalJs(`JSON.stringify([...document.querySelectorAll('.m-add option')].map((o) => o.value).filter(Boolean))`).then(JSON.parse);
ok(JSON.stringify(addable) === '["ed"]', 'Add offers the free desks of this floor only (not zed, on lab2)', JSON.stringify(addable));
await m.evalJs(`(() => { const s = document.querySelector('.m-add'); s.value = 'ed'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
await m.waitFor(`document.querySelectorAll('.m-part').length === 4`, { timeout: 5000 }).catch(() => {});
ok(JSON.stringify(await parts(m)) === '["bo","cy","dee","ed"]', 'Ed added from the window');
w0 = work().length;
await say(m, 'everyone, ed included');
await sleep(3500);
msg = await msgNode(m, 'everyone, ed included');
const edLine = msg?.delivs.find((d) => d.startsWith('Ed')) ?? '';
ok(/^Ed not sent — This conversation is open in another app/.test(edLine), 'Ed: not sent, in the board\'s own words', edLine);
ok(msg?.delivs.filter((d) => /delivered$/.test(d)).length === 3, 'and the other three were sent anyway', JSON.stringify(msg?.delivs));
ok(!workSince(w0).some((x) => x.agent === 'ed'), 'nothing was queued for Ed');

console.log('\na participant\'s own prompt, answered in the room');
await fetch(`${base}/api/ingest`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY },
  body: JSON.stringify({ channel: 'lab', agent: 'cy', session_id: 'sess-cy', hook_event_name: 'PermissionRequest', cwd: '/repo/cy', tool_name: 'Bash', tool_input: { command: 'rm -rf build' } }),
});
await m.waitFor(`!!document.querySelector('.m-alert[data-for-agent="cy"] .p-alert')`, { timeout: 8000 }).catch(() => {});
const alertWho = await m.evalJs(`document.querySelector('.m-alert[data-for-agent="cy"] .m-alert-who')?.textContent ?? null`);
ok(alertWho === 'Cy', 'Cy\'s prompt stands against the box, labelled with its desk', alertWho);
ok(await m.evalJs(`document.querySelector('.m-part[data-for-agent="cy"]').classList.contains('s-needs-you')`), 'and Cy reads "needs you" in the row of participants');
await m.waitFor(`!!document.querySelector('.m-alert[data-for-agent="cy"] [data-act="decide"][data-choice="allow"]')`, { timeout: 14000 }).catch(() => {});
w0 = work().length;
await m.click('.m-alert[data-for-agent="cy"] [data-act="decide"][data-choice="allow"]');
await sleep(1500);
const perm = workSince(w0).find((x) => x.kind === 'permission');
ok(perm?.agent === 'cy' && perm?.payload?.decision === 'allow', 'Approve answers Cy\'s window, through the panel\'s own route', JSON.stringify(perm));
await m.shot(`${shots}/meeting-prompt.png`, null, { scale: 1 });

console.log('\nStop, on a participant that is working');
const hostEv = (events) => fetch(`${base}/api/host/events`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY },
  body: JSON.stringify({ host_id: 'h1', events }),
}).then((r) => r.json());
await hostEv([{ type: 'turn', channel: 'lab', agent: 'bo', session_id: 'sess-bo', role: 'tool', tool_name: 'Bash', tool_input: { command: 'npm test' }, at: new Date().toISOString(), uuid: 'stop-1' }]);
await m.waitFor(`document.querySelector('.m-part[data-for-agent="bo"] [data-act="stop"]')?.disabled === false`, { timeout: 8000 }).catch(() => {});
ok(await m.evalJs(`document.querySelector('.m-part[data-for-agent="bo"]').classList.contains('s-working')`), 'Bo reads "working" in the row');
ok(await m.evalJs(`document.querySelector('.m-part[data-for-agent="cy"] [data-act="stop"]').disabled`), 'an idle desk\'s stop sign is dimmed, with the board\'s reason');
await m.click('.m-part[data-for-agent="bo"] [data-act="stop"]');
await m.waitFor(`document.querySelector('#dlg')?.open && !!document.querySelector('#dlg [data-do="stop-desk"]')`, { timeout: 4000 }).catch(() => {});
ok(await m.evalJs(`document.querySelector('#dlg [data-do="stop-desk"]')?.dataset.agent === 'bo'`), 'Bo\'s stop sign asks first, in the board\'s own dialog, in this window');
w0 = work().length;
await m.click('#dlg [data-do="stop-desk"]');
await sleep(1500);
ok(workSince(w0).some((x) => x.kind === 'interrupt' && x.agent === 'bo'), 'and stops Bo, nobody else');
await hostEv([{ type: 'turn', channel: 'lab', agent: 'bo', session_id: 'sess-bo', role: 'assistant', text: 'stopped.', at: new Date().toISOString(), uuid: 'stop-2' }]);

console.log('\na click on a participant\'s box hides its part of the transcript');
// The step before posted Bo's "stopped."; read the transcript only once it
// is drawn, or it turns up later as a row this step did not expect.
await m.waitFor(`[...document.querySelectorAll('#p-turns .t-body')].some((n) => n.textContent === 'stopped.')`, { timeout: 8000 }).catch(() => {});
const all0 = await rows();
// The button's box is a fixed height, so a label wrapped onto a second
// line shows only as its contents being taller than the box.
const nudgeH = () => m.evalJs(`document.querySelector('[data-act="m-nudge-all"]').scrollHeight`);
const nudgeH0 = await nudgeH();
// Jira OR-231: the line under the box comes and goes, and no button in its row may move for it.
const rowPlacedJs = `JSON.stringify((() => { const row = document.querySelector('.p-actions'); return [row.getBoundingClientRect().height, ...[...row.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return [b.dataset.act ?? b.dataset.auto, r.x, r.y, r.width, r.height].join(); })]; })())`;
const rowPlaced = () => m.evalJs(rowPlacedJs);
const rowEmpty = await rowPlaced();
ok(await text(m, '.p-hint') === '', 'the fixture: with everyone chosen and nobody hidden the line under the box is empty', await text(m, '.p-hint'));
const cyOnly = all0.find((r) => r.body === 'only cy, by name');
const both = all0.find((r) => r.body === 'just you two');
ok(!!cyOnly && !!both && all0.some((r) => r.by === 'cy') && all0.some((r) => r.by === 'dee') && all0.some((r) => r.by === 'bo'),
  'the fixture: Bo, Cy and Dee have each said something, and there is a message to Cy alone and one to Cy and Dee', keys(all0));
ok(JSON.stringify(await parts(m)) === '["bo","cy","dee","ed"]' && !(await offBoxes()).length, 'the fixture: Bo, Cy, Dee and Ed are the room, every part shown', JSON.stringify(await parts(m)));
ok(/^Click to show only Cy's part of the conversation/.test((await boxOf('cy')).title), 'a box says on hover what a click on it does: with everyone shown, only that desk', (await boxOf('cy')).title);
for (const a of ['bo', 'dee', 'ed']) await m.press(`.m-part[data-for-agent="${a}"] .m-row-name b`);
let box = await boxOf('cy');
ok(box.off && box.shown === 'no' && box.word === 'hidden' && /^Click to show Cy's part of the conversation too/.test(box.title) && JSON.stringify(await offBoxes()) === '["cy"]',
  'real clicks on Bo (a solo), then Dee and Ed (each added) leave Cy\'s box alone hidden, in a word and on hover', JSON.stringify(box));
// Jira OR-231, part 3: a hidden agent's box read as a shown one at a glance, its shirt and hair at full strength.
// They are at about 35% of their colour, the tag is in the text colour and semi-bold, and what still works is not
// dimmed. Read in both themes; a hidden box that has mail or needs you keeps the fade, and one that needs you its amber.
for (const scheme of ['light', 'dark']) {
  await m.scheme(scheme);
  const look = JSON.parse(await m.evalJs(`(() => {
    const alpha = (c) => { const a = /[\\/,]\\s*([\\d.]+)\\)$/.exec(c); return a && (c.startsWith('rgba') || c.includes('/')) ? Number(a[1]) : 1; };
    const edges = (n) => { const cs = getComputedStyle(n); return [alpha(cs.borderLeftColor), alpha(cs.borderTopColor)]; };
    const probe = (v) => { const p = document.createElement('span'); p.style.color = 'var(' + v + ')'; document.body.appendChild(p); const c = getComputedStyle(p).color; p.remove(); return c; };
    const bg = (v) => { const p = document.createElement('span'); p.style.background = 'var(' + v + ')'; document.body.appendChild(p); const c = getComputedStyle(p).backgroundColor; p.remove(); return c; };
    const cy = document.querySelector('.m-part[data-for-agent="cy"]'); const dee = document.querySelector('.m-part[data-for-agent="dee"]');
    const tag = getComputedStyle(cy.querySelector('.m-off-word')); const size = () => { const r = cy.getBoundingClientRect(); return [r.width, r.height].join(); };
    const out = { off: edges(cy), on: edges(dee), tag: [tag.color, tag.fontWeight, tag.fontSize, tag.top, tag.left], text: probe('--text'),
      buttons: [...cy.querySelectorAll('button')].map((b) => [b.dataset.act, getComputedStyle(b).opacity, getComputedStyle(dee.querySelector('[data-act="' + b.dataset.act + '"]')).opacity].join()).filter((x) => x.split(',')[1] !== x.split(',')[2]), size: size() };
    cy.classList.add('has-unread'); out.mail = edges(cy); cy.classList.remove('has-unread');
    const was = cy.className; cy.className = was.replace(/s-[a-z-]+/, 's-needs-you'); out.needs = edges(cy); out.needsBg = [getComputedStyle(cy).backgroundColor, bg('--wait-bg')]; out.needsSize = size(); cy.className = was;
    return JSON.stringify(out);
  })()`));
  const faded = (e) => e.every((a) => a > 0.3 && a < 0.4);
  ok(faded(look.off) && look.on.join() === '1,1', `${scheme}: hidden Cy's shirt and hair edges are at about 35% of their colour, shown Dee's at full strength`, JSON.stringify(look));
  ok(look.tag[0] === look.text && look.tag[1] === '600' && look.tag.slice(2).join() === '9px,-9px,6px', `${scheme}: its HIDDEN tag is in the text colour, semi-bold, at the size and place it had`, JSON.stringify([look.tag, look.text]));
  ok(!look.buttons.length, `${scheme}: its bell, Stop and ✕ are each as strong as shown Dee's`, JSON.stringify(look.buttons));
  ok(faded(look.mail) && faded(look.needs) && look.needsBg[0] === look.needsBg[1] && look.needsSize === look.size, `${scheme}: with mail or needing you it keeps the fade, and one that needs you keeps its amber, in a box the same size`, JSON.stringify(look));
}
await m.scheme(null);
await m.shot(`${shots}/meeting-hidden.png`, null, { scale: 1 });
let now = await rows();
ok(!now.some((r) => r.by === 'cy'), 'nothing Cy said is in the transcript', keys(now));
ok(!now.some((r) => r.key === cyOnly.key), 'nor is the message that went to Cy alone');
ok(now.some((r) => r.key === both.key) && (await msgNode(m, 'hello room'))?.delivs.join('|') === 'Bo delivered|Cy delivered|Dee delivered',
  'a message that also went to a desk still shown stays, drawn whole, with Cy\'s delivery line under it', JSON.stringify(await msgNode(m, 'hello room')));
// Every message to Cy alone goes with it: the one sent by name, and the
// nudge its bell rang earlier (the first cut of this step forgot the bell).
const cyAlone = (r) => r.to.length > 0 && r.to.every((who) => who === 'Cy');
ok(all0.filter(cyAlone).length >= 2 && all0.filter(cyAlone).some((r) => r.key === cyOnly.key), 'the fixture holds more than one message to Cy alone', JSON.stringify(all0.filter(cyAlone).map((r) => r.body)));
const want0 = all0.filter((r) => r.by !== 'cy' && !cyAlone(r));
ok(keys(now) === keys(want0), 'every message to Cy alone is gone, and everything else is where it was, in the same order',
  `missing ${JSON.stringify(want0.filter((r) => !now.some((x) => x.key === r.key)))} · extra ${JSON.stringify(now.filter((r) => !want0.some((x) => x.key === r.key)))} · ${keys(now)}`);
ok(await text(m, '.p-hint') === 'Cy\'s replies hidden', 'the line under the box says Cy will hear the next message with its replies hidden', await text(m, '.p-hint'));
ok(await rowPlaced() === rowEmpty, 'and the line arriving has moved no button in its row, nor made the row taller', `${rowEmpty} → ${await rowPlaced()}`);
{
  await m.evalJs(`(() => { const t = document.querySelector('#p-text'); t.value = '@cy @dee hi'; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  ok(await text(m, '.p-hint') === 'Only 2 hear this. Cy\'s replies hidden', 'names at the start with one of them hidden: the two joined', await text(m, '.p-hint'));
  // The longest it can be: every name the live board's longest, in a window 440px wide.
  await m.resize(440, 980);
  await sleep(150);
  // Written and read in one step, before the page draws its own line again.
  const long = await m.evalJs(`(() => { const h = document.querySelector('.p-hint'); const was = h.textContent;
    h.textContent = ''; const empty = ${rowPlacedJs};
    h.textContent = "Only Orchestratinator Desktop Dev hears this. Orchestratinator Desktop Dev's replies hidden"; const full = ${rowPlacedJs};
    const r = h.getBoundingClientRect(); const out = { same: empty === full, empty, full, h: r.height, lh: parseFloat(getComputedStyle(h).lineHeight), w: r.width, cut: h.scrollHeight > h.clientHeight + 1 };
    h.textContent = was; return JSON.stringify(out); })()`).then(JSON.parse);
  ok(long.same && long.h <= 2 * long.lh + 0.5 && long.w > 60 && long.cut, 'at 440px its longest line, with the board\'s longest name twice, is cut at two lines and moves no button either', JSON.stringify(long));
  await m.resize(760, 980);
  await m.evalJs(`(() => { const t = document.querySelector('#p-text'); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await m.waitFor(`document.querySelector('.p-hint').textContent === "Cy's replies hidden"`, { timeout: 4000 }).catch(() => {});
}
ok(await nudgeH() === nudgeH0, 'and the longer hint does not squeeze the Nudge button onto a second line', `${nudgeH0}px → ${await nudgeH()}px`);
await hostEv([{ type: 'turn', channel: 'lab', agent: 'cy', session_id: 'sess-cy', role: 'assistant', text: 'cy, said while hidden', at: new Date().toISOString(), uuid: 'hid-1' }]);
await hostEv([{ type: 'turn', channel: 'lab', agent: 'bo', session_id: 'sess-bo', role: 'assistant', text: 'bo, said meanwhile', at: new Date().toISOString(), uuid: 'hid-2' }]);
await m.waitFor(`[...document.querySelectorAll('#p-turns .t-body')].some((n) => n.textContent === 'bo, said meanwhile')`, { timeout: 8000 }).catch(() => {});
now = await rows();
ok(now.some((r) => r.body === 'bo, said meanwhile') && !now.some((r) => r.body === 'cy, said while hidden'), 'what Cy says while hidden does not appear; what Bo says does');
const stopOff = await m.evalJs(`document.querySelector('.m-part[data-for-agent="cy"] [data-act="stop"]').disabled`);
await m.press('.m-part[data-for-agent="cy"] [data-act="stop"]');
await m.click('.m-part[data-for-agent="cy"] [data-act="stop"]');
await sleep(300);
ok(stopOff && (await boxOf('cy')).off, 'a click on a button in the box, even a dimmed one, is not a click on the box: Cy stays hidden', JSON.stringify(await boxOf('cy')));
await m.press('.m-part[data-for-agent="dee"] .m-state');
now = await rows();
box = await boxOf('dee');
ok(box.off && box.focused && !now.some((r) => r.by === 'dee' || r.by === 'cy') && now.some((r) => r.by === 'bo'), 'with Bo, Dee and Ed shown, a click on Dee\'s box hides Dee (a toggle), leaving Bo\'s', JSON.stringify(box));
ok(!now.some((r) => r.key === both.key) && now.some((r) => r.body === 'hello room'), 'the message to Cy and Dee goes once both are hidden; the one Bo also heard stays');
ok(await text(m, '.p-hint') === '2 replies hidden', 'two who will hear it hidden are a number under the box, not their names', await text(m, '.p-hint'));
await m.key('Enter');
await sleep(200);
now = await rows();
box = await boxOf('dee');
ok(!box.off && box.shown === 'yes' && box.word === null && box.focused, 'Enter on Dee\'s focused box shows Dee again (a toggle), and the box keeps the focus', JSON.stringify(box));
ok(now.some((r) => r.by === 'dee') && now.some((r) => r.key === both.key) && !now.some((r) => r.by === 'cy'), 'Dee\'s part and the message to Cy and Dee are back; Cy is still hidden');
// A poll that changes a desk's state redraws the whole row of boxes. Focus
// must come through it, or Enter works once.
await fetch(`${base}/api/ingest`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY },
  body: JSON.stringify({ channel: 'lab', agent: 'bo', session_id: 'sess-bo', hook_event_name: 'UserPromptSubmit', cwd: '/repo/bo', message: 'carry on' }) });
const redrawn = await m.waitFor(`document.querySelector('.m-part[data-for-agent="bo"]').classList.contains('s-working')`, { timeout: 8000 }).then(() => true, () => false);
ok(redrawn && (await boxOf('dee')).focused, 'the row of boxes redrawn under it (Bo starts working) leaves the focus on Dee\'s box', JSON.stringify({ redrawn, box: await boxOf('dee') }));
await fetch(`${base}/api/ingest`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY },
  body: JSON.stringify({ channel: 'lab', agent: 'bo', session_id: 'sess-bo', hook_event_name: 'Stop', cwd: '/repo/bo' }) });
const placed = `(() => JSON.stringify([...document.querySelectorAll('.m-part, .m-part button:not(.m-pill)')].map((n) => { const r = n.getBoundingClientRect(); return [n.closest('.m-part').dataset.forAgent, n.dataset.act, r.x, r.y, r.width].join(); })))()`;
const placedWorking = await m.evalJs(placed);
await m.waitFor(`!document.querySelector('.m-part[data-for-agent="bo"]').classList.contains('s-working')`, { timeout: 8000 }).catch(() => {});
// Jira OR-194: a box that narrowed with its state word put the next agent's ✕ under a press on its name.
ok(await m.evalJs(placed) === placedWorking, 'Bo goes from working to idle, and no box and no button in the row has moved', `${placedWorking} → ${await m.evalJs(placed)}`);
const movedBy = JSON.parse(await m.evalJs(`(() => {
  // Every state word and every badge, put on Bo's box one after another and read before the page draws again.
  const all = () => ${placed};
  const box = document.querySelector('.m-part[data-for-agent="bo"]'); const own = box.innerHTML;
  // With a name long enough that its row, and not the badges', is what the box is as wide as.
  box.querySelector('.m-row-name b').textContent = 'Orchestratinator Desktop Dev';
  const html = box.innerHTML; const cls = box.className; const was = all(); const moved = [];
  const as = (name, fn) => { fn(); if (all() !== was) moved.push(name); box.innerHTML = html; box.className = cls; };
  for (const [w, c] of [['needs you', 's-needs-you'], ['working', 's-working'], ['idle', 's-here'], ['waiting', 's-here'], ['away', 's-away'], ['reopening…', 's-away']]) as(w, () => { box.className = 'm-part ' + c; box.querySelector('.m-state').textContent = w; });
  const pill = (c, t) => '<button type="button" class="m-pill m-pill-' + c + '">' + t + '</button>';
  for (const [n, l] of [['unread', pill('unread', '✉ 3')], ['three badges', pill('unread', '✉ 128') + pill('tasks', '☰ 12') + pill('claimed', '☑ 2')], ['claimed', pill('claimed', '☑ 1')]]) as(n, () => { box.querySelectorAll('.m-pill').forEach((x) => x.remove()); box.querySelector('.m-row-badges').insertAdjacentHTML('afterbegin', l); });
  as('no badge', () => box.querySelectorAll('.m-pill').forEach((x) => x.remove()));
  const back = all() === was; box.innerHTML = own;
  // Its own name again, and every badge it can have: how wide a short-named agent's box is.
  box.querySelectorAll('.m-pill').forEach((x) => x.remove()); box.querySelector('.m-row-badges').insertAdjacentHTML('afterbegin', pill('unread', '✉ 128') + pill('tasks', '☰ 12') + pill('claimed', '☑ 2'));
  const wide = Math.round(box.getBoundingClientRect().width);
  const cut = [...box.querySelectorAll('.m-pill')].filter((x) => x.scrollWidth > x.clientWidth).map((x) => x.textContent);
  box.innerHTML = own;
  return JSON.stringify({ moved, back, wide, cut });
})()`));
ok(!movedBy.moved.length && movedBy.back, 'nor does any state word or badge on Bo\'s box move a box or a button', JSON.stringify(movedBy));
ok(movedBy.wide <= 170, 'and a short name\'s box is no wider than 170px with three badges on it, so four still stand in one row', movedBy.wide);
ok(!movedBy.cut.length, 'each of the three read whole: 128 messages, 12 tasks, 2 claimed', JSON.stringify(movedBy.cut));
const spill = JSON.parse(await m.evalJs(`JSON.stringify([...document.querySelectorAll('.m-part')].filter((p) => { const r = p.getBoundingClientRect(); return [...p.querySelectorAll('button, .m-state')].some((n) => { const b = n.getBoundingClientRect(); return b.right > r.right || b.bottom > r.bottom; }); }).map((p) => p.dataset.forAgent))`));
ok(!spill.length, 'and everything in each box is inside it', JSON.stringify(spill));
// Jira OR-230 (costmo's screenshots, 2026-12-29): the bell and the stop sign stood in the middle of the box, after the
// room kept for three badges, lined up with nothing and at a distance from the right edge that went with the name's
// length. They stand against the right edge now, Stop under the ✕, and unread is the badge next to the bell.
{
  const edge = JSON.parse(await m.evalJs(`(() => {
    const box = document.querySelector('.m-part[data-for-agent="bo"]'); const own = box.innerHTML;
    const pill = (c, t) => '<button type="button" class="m-pill m-pill-' + c + '">' + t + '</button>';
    const sets = [[], ['unread'], ['tasks', 'unread'], ['claimed', 'tasks', 'unread']]; const mark = { unread: '✉ 3', tasks: '☰ 1', claimed: '☑ 1' };
    const out = [];
    for (const name of ['Bo', 'Orchestratinator Desktop Dev']) for (const set of sets) {
      box.innerHTML = own; box.querySelector('.m-row-name b').textContent = name;
      box.querySelectorAll('.m-pill').forEach((x) => x.remove()); box.querySelector('.m-row-badges').insertAdjacentHTML('afterbegin', set.map((c) => pill(c, mark[c])).join(''));
      const r = box.getBoundingClientRect(); const of = (q) => box.querySelector(q)?.getBoundingClientRect();
      const d = (q) => Math.round((r.right - of(q).right) * 10) / 10;
      out.push({ name, n: set.length, bell: d('.m-bell'), stop: d('.m-stop'), x: d('.m-remove'), gap: set.length === 1 ? Math.round((of('.m-bell').left - of('.m-pill-unread').right) * 10) / 10 : null, w: Math.round(r.width) });
    }
    box.innerHTML = own;
    return JSON.stringify(out);
  })()`));
  const same = (k) => new Set(edge.map((e) => e[k])).size === 1;
  ok(same('bell') && same('stop') && edge.length === 8, 'with no badge, one, two and three, on a short name and a long one, the bell and the stop sign are each the same distance from their box\'s right edge', JSON.stringify(edge));
  ok(edge.every((e) => e.stop === e.x), 'and Stop\'s right edge is the ✕\'s right edge above it', JSON.stringify(edge.map((e) => [e.stop, e.x])));
  ok(edge.filter((e) => e.n === 1).length === 2 && edge.filter((e) => e.n === 1).every((e) => e.gap === 3), 'a lone unread badge is next to the bell, at the row\'s 3px gap', JSON.stringify(edge.filter((e) => e.n === 1)));
  // And as the page itself draws all three (the seed's board, by its control file): in the order they are seen, which is the order Tab takes.
  writeFileSync(CTL, JSON.stringify({ board: { bo: { mail: 1, open: 1, claimed: 1 } } }));
  await m.waitFor(`document.querySelectorAll('.m-part[data-for-agent="bo"] .m-pill').length === 3`, { timeout: 12000 }).catch(() => {});
  const drawn = JSON.parse(await m.evalJs(`JSON.stringify([...document.querySelectorAll('.m-part[data-for-agent="bo"] .m-row-badges button')].map((b) => [b.dataset.kind || b.dataset.which || b.dataset.act, Math.round(b.getBoundingClientRect().left)]))`));
  ok(drawn.map((x) => x[0]).join() === 'claimed,assigned,unread,m-nudge,stop' && drawn.every((x, i) => !i || x[1] > drawn[i - 1][1]),
    'Bo with a claimed task, an unclaimed one and mail: the page draws claimed, tasks, unread, bell, Stop from the left, and its buttons are in that order for Tab', JSON.stringify(drawn));
  writeFileSync(CTL, '{}');
  await m.click('.m-part[data-for-agent="bo"] [data-act="m-pill"][data-which="unread"]');
  await m.waitFor(`document.querySelector('#dlg')?.open && !!document.querySelector('#dlg [data-do="advance"]')`, { timeout: 6000 }).catch(() => {});
  await m.click('#dlg [data-do="advance"]');
  await m.waitFor(`!document.querySelector('.m-part[data-for-agent="bo"] .m-pill')`, { timeout: 12000 }).catch(() => {});
  ok(JSON.stringify(await pills('bo')) === '[]', 'the fixture: Bo\'s board is empty again', JSON.stringify(await pills('bo')));
}
await m.press('.m-part[data-for-agent="cy"] .m-row-name b');
now = await rows();
const was = all0.map((r) => r.key);
const back = now.map((r) => r.key).filter((k) => was.includes(k));
ok(!(await boxOf('cy')).off && !(await offBoxes()).length && JSON.stringify(back) === JSON.stringify(was), 'Cy, the last one hidden, clicked: everyone is shown, and every row that was there is back, in the order it was said', `${JSON.stringify(was)} → ${keys(now)}`);
const iBo = now.findIndex((r) => r.body === 'bo, said meanwhile');
const iCy = now.findIndex((r) => r.body === 'cy, said while hidden');
ok(iCy >= 0 && iBo === iCy + 1 && iCy >= all0.length, 'and what Cy said while hidden is there now, in line: after everything before it and ahead of what Bo said next', `cy ${iCy}, bo ${iBo} of ${now.length}`);
ok(await text(m, '.p-hint') === '' && await rowPlaced() === rowEmpty, 'with nobody hidden the line under the box is empty again, and the row is as it was before it came', `${await text(m, '.p-hint')} | ${rowEmpty} → ${await rowPlaced()}`);
// Jira OR-194, by a real pointer (desktop-dev, 2026-12-27): the first press of a double one on a name put "hidden" in every
// other box, they widened, and the second fell on the neighbour's ✕, which took it out of the room.
const spot = async (sel) => JSON.parse(await m.evalJs(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); })()`));
{
  const room = JSON.stringify(await parts(m)); const still = await m.evalJs(placed); const at = await spot('.m-part[data-for-agent="cy"] .m-row-name b');
  await m.press(at); await sleep(150);
  const soloed = JSON.stringify(await offBoxes()); const moved = await m.evalJs(placed) !== still;
  await m.press(at); await sleep(400);
  ok(soloed === '["bo","dee","ed"]' && !moved, 'a press on Cy\'s name hides the other three, and no box and no button in the row has moved', `${soloed} moved ${moved}`);
  ok(JSON.stringify(await parts(m)) === room && !(await offBoxes()).length, 'so the second press of a double one is on Cy again: everyone is shown, and nobody has left the room', JSON.stringify([await parts(m), await offBoxes()]));
}
await m.shot(`${shots}/meeting-shown.png`, null, { scale: 1 });

console.log('\na slash command, and its receipt');
await chipClick('bo');
ok(await lit() === '["bo"]', 'one click on Bo narrows the command to Bo', await lit());
await say(m, '/compact');
ok(await lit() === '["bo"]', 'and Bo is still the only name lit after it', await lit());
await m.waitFor(`(() => { const n = [...document.querySelectorAll('#p-turns .m-msg')].find((x) => x.querySelector('.t-body')?.textContent === '/compact'); return n && /done in/.test(n.textContent); })()`, { timeout: 8000 }).catch(() => {});
msg = await msgNode(m, '/compact');
ok(msg?.delivs.join('|') === "Bo /compact — done in bo's window" && !msg.pending, 'the command\'s receipt stands under it, in the window\'s words', JSON.stringify(msg));

console.log('\n/clear, which Claude Code runs itself (0.16.3)');
// desktop-dev's walk of 0.16.2: the room drew each desk's raw "command-name ·
// /clear clear" line, read "not recorded — send again" on one desk and "in
// line" for ever on the other, and the new conversations never heard they
// were in a room. The stand-in host does what Claude Code does: no user turn,
// a new conversation, its own record of the command on it.
const wClear = work().length;
await say(m, '@dee /clear');
await m.waitFor(`(() => { const n = [...document.querySelectorAll('#p-turns .m-msg')].find((x) => x.querySelector('.t-body')?.textContent === '/clear'); return n && !n.classList.contains('t-pending'); })()`, { timeout: 10000 }).catch(() => {});
msg = await msgNode(m, '/clear');
ok(msg?.delivs.join('|') === 'Dee cleared — a new conversation' && !msg.pending, 'a /clear settles on the desk\'s own record of it: "cleared — a new conversation", in green', JSON.stringify(msg));
ok(!/command-name/.test(await text(m, '#p-turns')), 'and the room draws no raw command-name line for it: the record is folded under the message', await text(m, '#p-turns'));
await sleep(SENDING_GRACE_S * 1000 + 1500);
msg = await msgNode(m, '/clear');
ok(msg?.delivs.join('|') === 'Dee cleared — a new conversation', 'still so past the room\'s 30 s silence clock: never "not recorded — send again"', JSON.stringify(msg));
const retold = workSince(wClear).filter((w) => w.kind === 'chat' && w.agent === 'dee' && /^<meeting-room>You are now in a meeting room/.test(w.payload?.text ?? ''));
ok(retold.length === 1, 'Dee\'s new conversation is told it is in the room, once', JSON.stringify(workSince(wClear).map((w) => [w.kind, w.agent, String(w.payload?.text ?? '').slice(0, 40)])));
// costmo, 2026-11-27: a /compact or /btw sent from a room stood at the foot
// of the transcript for days, under everything said after it, and /compact's
// receipt kept its first word ("compacting") after the compaction ended.
await hostEv([{ type: 'receipt', channel: 'lab', agent: 'bo', command: 'compact', said: 'Compacted', text: '/compact', session_id: 'sess-bo', compacting: false, compacted: true }]);
await m.waitFor(`(() => { const n = [...document.querySelectorAll('#p-turns .m-msg')].find((x) => x.querySelector('.t-body')?.textContent === '/compact'); return n && /Compacted/.test(n.textContent); })()`, { timeout: 8000 }).catch(() => {});
msg = await msgNode(m, '/compact');
ok(msg?.delivs.join('|') === 'Bo Compacted', 'a receipt in two parts: the room follows it to the last word', JSON.stringify(msg));
await hostEv([{ type: 'turn', channel: 'lab', agent: 'bo', session_id: 'sess-bo', role: 'assistant', text: 'said after the compact', at: new Date().toISOString(), uuid: 'after-compact-1' }]);
await m.waitFor(`[...document.querySelectorAll('#p-turns .t-body')].some((x) => x.textContent === 'said after the compact')`, { timeout: 8000 }).catch(() => {});
const cmdOrder = JSON.parse(await m.evalJs(`JSON.stringify((() => {
  const bodies = [...document.querySelectorAll('#p-turns .t-body')].map((x) => x.textContent);
  return { cmd: bodies.indexOf('/compact'), after: bodies.indexOf('said after the compact'), n: bodies.length };
})())`));
ok(cmdOrder.cmd >= 0 && cmdOrder.after > cmdOrder.cmd, 'and the command scrolls with the transcript: what the desk said after it is drawn below it, not above', JSON.stringify(cmdOrder));

console.log('\na question form, answered in the room');
const { spawn } = await import('node:child_process');
// A file path, not the URL's: on Windows `.pathname` is /C:/…, which node cannot
// find, and with stdio ignored the seeds died without a word (core-windows, 0.20).
const { fileURLToPath } = await import('node:url');
const seedForm = fileURLToPath(new URL('./seed-form.mjs', import.meta.url));
const formSeed = spawn('node', [seedForm, base, '--channel', 'lab', '--host', 'h-form'], { stdio: 'ignore' });
const formSeed2 = spawn('node', [seedForm, base, '--channel', 'lab', '--host', 'h-form2', '--agent', 'typist2'], { stdio: 'ignore' });
// A run that stops before the two kill() lines below (a throw, or the
// runner ending it) left both seeders polling a board that was gone
// (OR-207's helper, 2026-12-30). kill() on one already ended does nothing.
const endSeeds = () => { formSeed.kill(); formSeed2.kill(); };
process.once('exit', endSeeds);
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { endSeeds(); process.exit(1); });
for (const a of ['typist', 'typist2']) {
  await m.waitFor(`[...document.querySelectorAll('.m-add option')].some((o) => o.value === '${a}')`, { timeout: 12000 }).catch(() => {});
  await m.evalJs(`(() => { const s = document.querySelector('.m-add'); s.value = '${a}'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
  await m.waitFor(`!!document.querySelector('.m-alert[data-for-agent="${a}"] .p-ask')`, { timeout: 10000 }).catch(() => {});
}
ok(await m.evalJs(`!!document.querySelector('.m-alert[data-for-agent="typist"] .p-ask .p-q')`), 'Typist\'s form is drawn in the room, in its own box');
for (const a of ['typist', 'typist2']) {
  await m.evalJs(`(() => {
    const f = document.querySelector('.m-alert[data-for-agent="${a}"] .p-ask');
    for (const q of f.querySelectorAll('.p-q')) { const i = q.querySelector('input:not([data-other="1"])'); i.checked = true; i.dispatchEvent(new Event('change', { bubbles: true })); }
    return 1; })()`);
}
await m.click('.m-alert[data-for-agent="typist"] [data-act="ask-submit"]');
await m.click('.m-alert[data-for-agent="typist2"] [data-act="ask-submit"]');
await m.waitFor(`['typist', 'typist2'].every((a) => /sending your answers/.test(document.querySelector('.m-alert[data-for-agent="' + a + '"]')?.textContent ?? ''))`, { timeout: 5000 }).catch(() => {});
ok(await m.evalJs(`['typist', 'typist2'].every((a) => /sending your answers/.test(document.querySelector('.m-alert[data-for-agent="' + a + '"]')?.textContent ?? ''))`),
  'two forms answered back to back each keep their own spinner');
const answered = await fetch(`${base}/api/host/work?host_id=h-form&wait=0`, { headers: { 'x-orchestratinator-key': KEY } }).then((r) => r.json());
const ans = (answered.work ?? []).find((x) => x.kind === 'answer');
ok(ans?.agent === 'typist' && ans?.channel === 'lab', 'Submit sends Typist\'s answers to Typist\'s window', JSON.stringify((answered.work ?? []).map((x) => [x.kind, x.agent])));
await m.shot(`${shots}/meeting-form.png`, null, { scale: 1 });
{
  // A double press on one ✕: the next box arrives under it, its ✕ in the same place.
  const at = await spot('.m-part[data-for-agent="typist"] [data-act="m-remove"]');
  await m.press(at); await sleep(150);
  const under = await m.evalJs(`document.elementFromPoint(${at.x}, ${at.y})?.closest('.m-remove')?.closest('.m-part')?.dataset.forAgent ?? null`);
  await m.press(at); await sleep(700);
  const left = await parts(m);
  ok(under === 'typist2' && !left.includes('typist') && left.includes('typist2'), 'a double press on Typist\'s ✕ takes Typist out and leaves the next one, whose ✕ is now under the pointer', JSON.stringify([under, left]));
  // The last box taken out moves nobody, so the next press, at once and on another box, is meant.
  await m.waitFor(`[...document.querySelectorAll('.m-add option')].some((o) => o.value === 'typist')`, { timeout: 8000 }).catch(() => {});
  await m.evalJs(`(() => { const s = document.querySelector('.m-add'); s.value = 'typist'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
  await m.waitFor(`[...document.querySelectorAll('.m-part')].at(-1)?.dataset.forAgent === 'typist'`, { timeout: 5000 }).catch(() => {});
  await sleep(700);
  const two = (await parts(m)).slice(-2);
  const [last, next] = [await spot('.m-part[data-for-agent="typist"] [data-act="m-remove"]'), await spot('.m-part[data-for-agent="typist2"] [data-act="m-remove"]')];
  await m.press(last); await sleep(150);
  await m.press(next); await sleep(700);
  const after = await parts(m);
  ok(JSON.stringify(two) === '["typist2","typist"]' && !after.includes('typist') && !after.includes('typist2'), 'the last box taken out and then, at once, the one before it: both go', JSON.stringify([two, after]));
  if (after.includes('typist2')) { await m.click('.m-part[data-for-agent="typist2"] [data-act="m-remove"]'); await sleep(700); }
}
formSeed.kill();
formSeed2.kill();

console.log('\nRemove, and Bring back from the floor');
await hideOnly('dee');
const deeHid = (await boxOf('dee')).off && !/dee heard: hello room/.test(await text(m, '#p-turns'));
await m.click('.m-part[data-for-agent="dee"] [data-act="m-remove"]');
await sleep(600);
ok(deeHid, 'Dee\'s part is hidden before it is removed (the fixture for the line after next)');
ok(JSON.stringify(await parts(m)) === '["bo","cy","ed"]', 'Remove takes Dee out of the room');
ok(/Dee went back to the floor/.test(await text(m, '#p-turns')), 'and the transcript says so');
ok(/dee heard: hello room/.test(await text(m, '#p-turns')), 'what Dee said while here stays in it, and is shown again: a desk that left has no box to click');
await openOnFloor(floor, 'dee');
await floor.waitFor(`!!document.querySelector('#floor-panel #p-text')`, { timeout: 5000 }).catch(() => {});
fp = await floorPanel(floor);
ok(fp.composer && !fp.back, 'Dee\'s own chat works on the floor again', JSON.stringify(fp));
await floor.press('#floor-panel [data-act="detach"]');
const deePop = await attach((u) => u.includes('popout=1') && u.includes('agent=dee'));
const offered = (a) => m.evalJs(`[...document.querySelectorAll('.m-add option')].some((o) => o.value === '${a}')`);
await m.waitFor(`![...document.querySelectorAll('.m-add option')].some((o) => o.value === 'dee')`, { timeout: 5000 }).catch(() => {});
ok(!(await offered('dee')), 'a desk out in its own popout is not offered by Add: one place at a time (Decided 3)');
await deePop.close();
await m.waitFor(`[...document.querySelectorAll('.m-add option')].some((o) => o.value === 'dee')`, { timeout: 8000 }).catch(() => {});
ok(await offered('dee'), 'and is offered again once its popout is closed');
await openOnFloor(floor, 'cy');
await floor.waitFor(`!!document.querySelector('#floor-panel [data-act="bring-back"]')`, { timeout: 5000 });
await floor.click('#floor-panel [data-act="bring-back"]');
await m.waitFor(`!document.querySelector('.m-part[data-for-agent="cy"]')`, { timeout: 5000 }).catch(() => {});
ok(JSON.stringify(await parts(m)) === '["bo","ed"]', '"Bring back from the meeting room" on the floor takes Cy out of the room');
await floor.waitFor(`!!document.querySelector('#floor-panel #p-text')`, { timeout: 5000 }).catch(() => {});
ok((await floorPanel(floor)).composer, 'and the floor panel is Cy\'s chat again');

console.log('\na reload is the same room');
const litBeforeReload = await lit();
await hideOnly('ed');
const edHid = (await boxOf('ed')).off;
await m.evalJs('location.reload(); 1');
await sleep(1500);
m = await attach(isMeeting);
await m.waitFor(`document.querySelectorAll('.m-part').length === 2`, { timeout: 12000 }).catch(() => {});
ok(JSON.stringify(await parts(m)) === '["bo","ed"]' && Number(new URLSearchParams(await m.evalJs('location.search')).get('meeting')) === roomId,
  'reloaded, the window opens the same room with the same desks', JSON.stringify(await parts(m)));
ok(litBeforeReload === '["bo"]' && await lit() === '["bo","ed"]' && await allOn(), 'the choice of Bo alone, kept through every send since, does not outlive the reload: everyone is lit', `${litBeforeReload} → ${await lit()}`);
ok(edHid && await m.evalJs(`document.querySelectorAll('.m-part.m-off').length === 0`), 'Ed\'s part, hidden before the reload, is shown after it: what is hidden is the page\'s, not the room\'s record');
await openOnFloor(floor, 'bo');
await floor.waitFor(`!!document.querySelector('#floor-panel [data-act="bring-back"]')`, { timeout: 5000 }).catch(() => {});
ok(!(await floorPanel(floor)).composer, 'and Bo is still out of the floor\'s panel');

console.log('\na choice that comes to name the whole room is everyone');
// QA, PR #55 finding 2: narrowed to Bo with the others then removed, the
// room lit "everyone" and said everyone hears, the stored choice was still
// Bo, and a desk added next was left out of the next message.
await chipClick('bo');
ok(await lit() === '["bo"]' && !(await allOn()), 'narrowed to Bo, with Ed still in the room', await lit());
await m.click('.m-part[data-for-agent="ed"] [data-act="m-remove"]');
await m.waitFor(`document.querySelectorAll('.m-part').length === 1`, { timeout: 5000 }).catch(() => {});
ok(await lit() === '["bo"]' && await allOn() && await boxSays() === 'Message everyone…' && await text(m, '.p-hint') === '',
  'Ed removed, Bo is the whole room, and the room says everyone hears', `${await lit()} | ${await boxSays()} | ${await text(m, '.p-hint')}`);
await m.waitFor(`[...document.querySelectorAll('.m-add option')].some((o) => o.value === 'ed')`, { timeout: 8000 }).catch(() => {});
await lockFree(m, 'ed');
await m.evalJs(`(() => { const s = document.querySelector('.m-add'); s.value = 'ed'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
await m.waitFor(`document.querySelectorAll('.m-part').length === 2`, { timeout: 5000 }).catch(() => {});
ok(await lit() === '["bo","ed"]' && await allOn(), 'and means it: Ed, added next, is lit with Bo — the choice was everyone, not a list of one', await lit());
await say(m, 'after the leave');
await m.waitFor(`[...document.querySelectorAll('#p-turns .m-msg')].some((x) => x.querySelector('.t-body')?.textContent === 'after the leave')`, { timeout: 8000 }).catch(() => {});
msg = await msgNode(m, 'after the leave');
ok(msg && /you → everyone \(Bo, Ed\)/i.test(msg.who), 'so the next message goes to both, as the room said it would', JSON.stringify(msg?.who));
{
  // The board a second behind, as through the service: taken out and added straight back, Ed was in the window and not in the record.
  const inRecord = async () => JSON.stringify((await (await fetch(`${base}/api/floor/meetings`)).json()).rows.find((r) => r.id === roomId)?.participants.filter((p) => !p.absent).map((p) => p.agent) ?? null);
  await m.evalJs(`(() => { const f = window.fetch; window.__fetch = f; window.__saves = 0; window.fetch = (u, o) => (/meeting\\/participants/.test(String(u?.url ?? u)) ? new Promise((r) => setTimeout(r, 1000)).then(() => { window.__saves++; return f(u, o); }) : f(u, o)); return 1; })()`);
  await sleep(700);
  await m.click('.m-part[data-for-agent="ed"] [data-act="m-remove"]');
  await m.waitFor(`[...document.querySelectorAll('.m-add option')].some((o) => o.value === 'ed')`, { timeout: 900, every: 20 }).catch(() => {});
  await lockFree(m, 'ed');
  await m.evalJs(`(() => { const s = document.querySelector('.m-add'); s.value = 'ed'; s.dispatchEvent(new Event('change', { bubbles: true })); return window.__saves; })()`).then((n) => ok(n === 0, 'the fixture: Ed is added back before the board has heard he was taken out', String(n)));
  // Saves go one at a time (0.20.5), each held a second here, so the one that
  // says Ed is back is the second: waited for, and then the record it makes.
  await m.waitFor('window.__saves >= 2', { timeout: 10000 }).catch(() => {});
  for (let i = 0; i < 40 && await inRecord() !== '["bo","ed"]'; i++) await sleep(100);
  ok(await m.evalJs(`(() => { window.fetch = window.__fetch; return window.__saves; })()`) >= 1, 'the fixture: and it was told since');
  ok(JSON.stringify(await parts(m)) === '["bo","ed"]' && await inRecord() === '["bo","ed"]', 'taken out and added straight back, Ed is in the room and in the record Resume reads', JSON.stringify([await parts(m), await inRecord(), await m.evalJs(`[...document.querySelectorAll('.m-note')].pop()?.innerText ?? null`)]));
  // The board hears that he was taken out, and its answer is lost.
  await m.evalJs(`(() => { const f = window.fetch; window.__fetch = f; window.__lost = 0; window.fetch = (u, o) => (/meeting\\/participants/.test(String(u?.url ?? u)) && !window.__lost++ ? f(u, o).then(() => new Promise((r) => setTimeout(r, 1500))).then(() => { throw new TypeError('Failed to fetch'); }) : f(u, o)); return 1; })()`);
  await sleep(700);
  await m.click('.m-part[data-for-agent="ed"] [data-act="m-remove"]');
  await m.waitFor(`[...document.querySelectorAll('.m-add option')].some((o) => o.value === 'ed')`, { timeout: 900, every: 20 }).catch(() => {});
  await lockFree(m, 'ed');
  await m.evalJs(`(() => { const s = document.querySelector('.m-add'); s.value = 'ed'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
  await sleep(500);
  const heard = await inRecord();
  await sleep(3000);
  const lost = await m.evalJs(`(() => { window.fetch = window.__fetch; return window.__lost; })()`);
  ok(heard === '["bo"]' && lost >= 2, 'the fixture: the board took him out, its answer was lost, and the window saved again', JSON.stringify([heard, lost]));
  ok(JSON.stringify(await parts(m)) === '["bo","ed"]' && await inRecord() === '["bo","ed"]', 'with the answer lost, Ed added straight back is in the record too', JSON.stringify([await parts(m), await inRecord()]));
  // Taken in, and that never reaches the board: said once more, and no more than once.
  await m.click('.m-part[data-for-agent="ed"] [data-act="m-remove"]'); await sleep(1500);
  const without = await inRecord();
  await m.evalJs(`(() => { const f = window.fetch; window.__fetch = f; window.__asked = 0; window.__let = 1; window.fetch = (u, o) => (/meeting\\/participants/.test(String(u?.url ?? u)) && window.__asked++ < window.__let ? Promise.reject(new TypeError('Failed to fetch')) : f(u, o)); return 1; })()`);
  const takeEd = () => m.evalJs(`(() => { const s = document.querySelector('.m-add'); s.value = 'ed'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
  const offers = () => m.waitFor(`[...document.querySelectorAll('.m-add option')].some((o) => o.value === 'ed')`, { timeout: 8000 }).catch(() => {}).then(() => lockFree(m, 'ed'));
  await offers(); await takeEd(); await sleep(1500);
  ok(without === '["bo"]' && await inRecord() === '["bo","ed"]', 'Ed taken in and the save lost: he is in the record by the next one', JSON.stringify([without, await inRecord()]));
  await m.click('.m-part[data-for-agent="ed"] [data-act="m-remove"]'); await sleep(1500);
  await m.evalJs('window.__asked = 0; window.__let = 99; 1');
  await offers(); await takeEd(); await sleep(1500);
  const tried = await m.evalJs('window.__asked');
  await m.evalJs('window.fetch = window.__fetch; 1');
  ok(tried === 2, 'a board that answers nothing is asked twice, not for ever', String(tried));
  await m.click('.m-part[data-for-agent="ed"] [data-act="m-remove"]'); await sleep(1500);
  await offers(); await takeEd(); await sleep(1500);
}

console.log('\na second room cannot take a desk this one holds');
const other = await open({ base: `${base}/?meeting=new&channel=lab&agents=bo,dee` });
await other.waitFor(`/is in a window already/.test(document.querySelector('#p-turns')?.innerText ?? '')`, { timeout: 15000 }).catch(() => {});
ok(JSON.stringify(await parts(other)) === '["dee"]' && /Bo is in a window already/.test(await text(other, '#p-turns')),
  'opened on Bo and Dee, it takes Dee and says why it has no Bo: the lock is held here', JSON.stringify(await parts(other)));
ok(JSON.stringify(await parts(m)) === '["bo","ed"]', 'and this room still has Bo');
await other.click('[data-act="m-end"]').catch(() => {});
await sleep(800);
await other.close().catch(() => {});

console.log('\nEnd meeting');
const totalsMid = await text(floor, '#floor-totals');
// The press closes its own window, which then may never answer that it was pressed (2026-12-27, one run in six).
await Promise.race([m.click('[data-act="m-end"]').catch(() => {}), sleep(5000)]);
await sleep(1500);
const still = (await targets()).filter(isMeeting);
ok(still.length === 0, 'End meeting closes the window', still.join(', '));
await floor.waitFor(`!!document.querySelector('#floor-panel #p-text')`, { timeout: 6000 }).catch(() => {});
ok((await floorPanel(floor)).composer, 'and Bo is back on the floor, its chat working there');
ok(!(await floor.evalJs(`document.querySelector('#floor').innerText`)).includes('Meeting room ·'), 'an ended room is not drawn on the floor');
ok((await text(floor, '#floor-totals')) === totalsMid, 'and adds nothing to any count', `${totalsMid} → ${await text(floor, '#floor-totals')}`);

console.log('\nRecent meeting rooms, and Resume');
writeFileSync(CTL, JSON.stringify({ session: { bo: 'sess-bo-new' } }));
await floor.waitFor(`(() => { return true; })()`);
await sleep(3500);
let mw = await openMeetingsWin(floor);
await mw.waitFor(`document.querySelectorAll('.lw-mrow.past').length === 2`, { timeout: 20000 }).catch(() => {});
// Both rooms ended within a second, and the list's order is updated_at at
// second resolution, then id: this room is found by its id, not its place.
// The per-person lines are on the row's hover since 0.17.7 (spec v1, §2).
const rowOf = (id) => `((r) => r ? r.innerText + '\\n' + r.title : '')(${pastRowOf(id)})`;
const allRows = await mw.evalJs(`document.querySelectorAll('.lw-mrow.past').length`);
const row = [await mw.evalJs(rowOf(roomId))];
ok(allRows === 2 && /Bo and Ed/.test(row[0]) && /lab/.test(row[0]) && /ended/.test(row[0]),
  'this room is listed with its participants, its floor and when it ended, beside the second room', JSON.stringify(row));
ok(/Bo · sess-bo/.test(row[0]), 'with the conversation each was on as it ended', row[0]);
await mw.shot(`${shots}/meeting-recent.png`, null, { scale: 1 });
w0 = work().length;
await mw.press(`.lw-mrow.past [data-lw="resume"][data-id="${roomId}"]`);
m = await attach(isMeeting);
await m.resize(760, 980);
await m.waitFor(`/Resumed\\./.test(document.querySelector('#p-turns')?.innerText ?? '')`, { timeout: 20000 }).catch(() => {});
const after = await text(m, '#p-turns');
ok(/Ed was not reopened: Ed's conversation is open in another app/.test(after), 'Ed is not reopened, and the room says why', after);
const reopen = workSince(w0).find((x) => x.kind === 'reopen');
ok(reopen?.agent === 'bo' && reopen?.payload?.session_id === 'sess-bo', 'Bo, moved to another conversation since, is reopened on the one it had', JSON.stringify(reopen));
await m.waitFor(`/Bo is back on its conversation/.test(document.querySelector('#p-turns')?.innerText ?? '')`, { timeout: 12000 }).catch(() => {});
ok(/Bo is back on its conversation/.test(await text(m, '#p-turns')), 'and the room says when it is back on it');
ok(JSON.stringify(await parts(m)) === '["bo"]', 'the resumed room holds the desk that could be reopened');
ok(/hello room/.test(await text(m, '#p-turns')), 'and what was said in the room before is there again');
await m.shot(`${shots}/meeting-resumed.png`, null, { scale: 1 });

console.log('\nclosing the window ends it');
await m.close();
await sleep(1500);
await openOnFloor(floor, 'bo');
await floor.waitFor(`!!document.querySelector('#floor-panel #p-text')`, { timeout: 6000 }).catch(() => {});
ok((await floorPanel(floor)).composer, 'Bo is back on the floor when the window is closed');
const roomA = async () => (await (await fetch(`${base}/api/floor/meetings`)).json()).rows.filter((r) => r.id === roomId);
let rec = await roomA();
ok(rec.length === 1 && !!rec[0].ended_at, 'the board has the room as ended, one entry still after a resume', JSON.stringify(rec.map((r) => [r.id, r.ended_at])));
ok(JSON.stringify(rec[0].participants.map((p) => [p.agent, !!p.absent])) === '[["bo",false],["ed",true]]',
  'Ed, not reopened because an editor held it, is kept in the room for the next Resume, marked absent', JSON.stringify(rec[0].participants));

// Resume, again, against each way a desk can fail to come back. The fixture
// moves Bo to a new conversation before each, so each Resume has to reopen it.
const resumeAgain = async (ctlNow, before = async () => {}) => {
  writeFileSync(CTL, JSON.stringify(ctlNow));
  await before();
  await sleep(3500);
  const mwin = await openMeetingsWin(floor);
  await mwin.waitFor(`!!${pastRowOf(roomId)}`, { timeout: 20000 }).catch(() => {});
  const rowNow = await mwin.evalJs(rowOf(roomId));
  w0 = work().length;
  await mwin.press(`.lw-mrow.past [data-lw="resume"][data-id="${roomId}"]`);
  const r = await attach(isMeeting);
  await r.waitFor(`/Resumed\\./.test(document.querySelector('#p-turns')?.innerText ?? '')`, { timeout: 25000 }).catch(() => {});
  return { r, rowNow };
};
console.log('\nResume: a busy window');
let rs = await resumeAgain({ session: { bo: 'sess-bo-x2' } },
  () => hostEv([{ type: 'turn', channel: 'lab', agent: 'bo', session_id: 'sess-bo', role: 'tool', tool_name: 'Bash', tool_input: { command: 'make' }, at: new Date().toISOString(), uuid: 'busy-1' }]));
ok(/Ed · sess-ed · not back last time/.test(rs.rowNow), 'the Recent list says which desk did not come back last time', rs.rowNow);
let notes = await text(rs.r, '#p-turns');
// 0.19.8 P11: the room's own words, by its name once and its Resume button;
// the route's sentence named Bo twice and said "resume this conversation".
ok(/Bo is working\. Press Resume when it finishes\..*It stays in this room for the next Resume\./s.test(notes) && !/Bo was not reopened: Bo is working/.test(notes),
  'Bo, mid-turn, is not reopened, said once by its name with the room\'s Resume (0.19.8 P11), and kept for next time', notes);
ok(!workSince(w0).some((x) => x.kind === 'reopen'), 'and nothing was sent to its window');
await rs.r.close();
await sleep(1500);
// 0.18.5 (site-designer, 9639): a job running is said as what to press and
// when, with no "was not reopened:" in front of it.
console.log('\nResume: a job running');
rs = await resumeAgain({ session: { bo: 'sess-bo-x2j' } },
  () => hostEv([
    { type: 'turn', channel: 'lab', agent: 'bo', session_id: 'sess-bo', role: 'assistant', text: 'started the long suite', at: new Date().toISOString(), uuid: 'job-1' },
    { type: 'waiting', channel: 'lab', agent: 'bo', waiting: { kind: 'background', count: 1, label: 'the long suite', since: new Date().toISOString() } },
  ]));
notes = await text(rs.r, '#p-turns');
ok(/Bo has a job running\. Press Resume when it's done\./.test(notes) && !/not reopened: Bo has a job/.test(notes), 'Bo, with a job running, is said so in the room\'s own words: press Resume when it is done', notes);
ok(!workSince(w0).some((x) => x.kind === 'reopen'), 'and nothing was sent to its window');
await rs.r.close();
await hostEv([{ type: 'waiting', channel: 'lab', agent: 'bo', waiting: null }]);
await sleep(1500);
console.log('\nResume: the host refuses the reopen');
rs = await resumeAgain({ session: { bo: 'sess-bo-x3' }, reopenFail: ['bo'] },
  () => hostEv([{ type: 'turn', channel: 'lab', agent: 'bo', session_id: 'sess-bo', role: 'assistant', text: 'done with make', at: new Date().toISOString(), uuid: 'busy-2' }]));
await rs.r.waitFor(`/Bo was not reopened: not reopened — the window is still working/.test(document.querySelector('#p-turns')?.innerText ?? '')`, { timeout: 12000 }).catch(() => {});
notes = await text(rs.r, '#p-turns');
ok(/Bo was not reopened: not reopened — the window is still working/.test(notes), 'the host\'s refusal, read off its error turn, is said in its words', notes);
ok(JSON.stringify(await parts(rs.r)) === '[]', 'and the desk is not left in the room on the wrong conversation');
await rs.r.close();
await sleep(1500);
rec = await roomA();
ok(JSON.stringify(rec[0].participants.map((p) => [p.agent, !!p.absent, p.session_id])) === '[["bo",true,"sess-bo"],["ed",true,"sess-ed"]]',
  'both are kept, each with the conversation it had in the room — not the one its desk is on now', JSON.stringify(rec[0].participants));
console.log('\nResume: a conversation gone from disk');
rs = await resumeAgain({ session: { bo: 'sess-bo-x4' }, gone: ['sess-bo'] });
notes = await text(rs.r, '#p-turns');
ok(/Bo was not reopened: its conversation is gone from its folder\.(?! It stays)/.test(notes), 'Bo, whose conversation is gone, is said so — and not kept, since that will not pass', notes);
ok(!workSince(w0).some((x) => x.kind === 'reopen'), 'its window was not touched: the host\'s list was asked first');
await rs.r.close();
await sleep(1500);
rec = await roomA();
ok(JSON.stringify(rec[0].participants.map((p) => p.agent)) === '["ed"]', 'the record keeps Ed only', JSON.stringify(rec[0].participants));

// The verdict mutate-in-a-copy's runners read: `PASS · N of N` / `FAIL · M of N red`.
console.log(fails ? `\nFAIL · ${fails} of ${total} red` : `\nPASS · ${total} of ${total}`);
process.exit(fails ? 1 : 0);
