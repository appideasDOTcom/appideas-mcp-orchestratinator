#!/usr/bin/env node
/**
 * "Add a desk…" in a meeting room's window offers agents that are in another
 * meeting too (OR-231, part 2; costmo, 2026-12-29), as a person meets it: the
 * list, the choice, the new session in the second room, and the first room
 * carrying on. On seed-sessions.mjs's floor and host.
 *
 *   run-check-meeting-add.sh <dir>       # the whole fixture; see there
 *
 * Two meetings beside the one being added to: one with a window in this
 * browser, one with none (made as a phone makes it), whose agent is hidden
 * on the floor as well. What Add decides is in test/floor.mjs ("one agent,
 * several sessions"); this is what the window draws, sends and saves.
 */
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { open } from './drive.mjs';

const [base, shots, WORK, DB, CTL] = process.argv.slice(2);
const REPO = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const Database = createRequire(`${REPO}/package.json`)('better-sqlite3');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = JSON.stringify;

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

const work = () => readFileSync(WORK, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const workSince = (n) => work().slice(n);
const post = async (path, body) => (await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: J(body) })).json();
const api = async () => (await fetch(`${base}/api/floor`)).json();
const deskNow = async (a) => (await api()).channels.find((c) => c.channel === 'lab')?.desks.find((d) => d.agent === a) ?? null;
const meetingNow = async (id) => (await api()).meetings.find((m) => m.id === id) ?? null;
const until = async (fn, ms = 10000) => { for (const stop = Date.now() + ms; Date.now() < stop; await sleep(150)) { const v = await fn(); if (v) return v; } return null; };
const waited = (page, expr, msg, opts = {}) => page.waitFor(expr, { timeout: 10000, ...opts }).then(() => ok(true, msg), (e) => ok(false, msg, e.message.split('\n')[0]));
const age = (agent) => { const db = new Database(DB); try { db.prepare(`UPDATE desk_twins SET created_at = datetime('now', '-60 seconds') WHERE agent = ?`).run(agent); } finally { db.close(); } };

const OPTIONS = `JSON.stringify([...document.querySelectorAll('.m-add option')].filter((o) => o.value).map((o) => [o.textContent, o.disabled]))`;
const options = (m) => m.evalJs(OPTIONS).then(JSON.parse);
const offers = (m, want, msg) => waited(m, `${OPTIONS} === ${J(J(want))}`, msg).then(async () => { if (J(await options(m)) !== J(want)) console.log(`      read ${J(await options(m))}`); });
const parts = (m) => m.evalJs(`JSON.stringify([...document.querySelectorAll('.m-part')].map((n) => n.dataset.forAgent))`).then(JSON.parse);
const notes = (m) => m.evalJs(`JSON.stringify([...document.querySelectorAll('.m-note')].map((n) => n.textContent))`).then(JSON.parse);
// As every check here chooses in it: a native list is not in the page to press.
const choose = (m, agent, times = 1) => m.evalJs(`(() => { for (let i = 0; i < ${times}; i++) { const s = document.querySelector('.m-add'); s.value = ${J(agent)}; if (s.value === ${J(agent)}) s.dispatchEvent(new Event('change', { bubbles: true })); } return 1; })()`);
const say = async (m, words) => {
  await m.evalJs(`(() => { const t = document.querySelector('#p-text'); t.value = ${J(words)}; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await m.click('#floor-panel [data-act="send"]');
};
const room = async (agent) => {
  const m = await open({ base: `${base}/?meeting=new&channel=lab&agents=${agent}` });
  await m.waitFor(`document.querySelectorAll('.m-part').length === 1 && /[?&]meeting=\\d+$/.test(location.search)`, { timeout: 20000 });
  return { m, id: Number(new URLSearchParams(await m.evalJs('location.search')).get('meeting')) };
};

console.log('\nwhat Add offers');
await post('/api/admin/desk/hide', { channel: 'lab', agent: 'dev', hidden: true });
const P = (await post('/api/floor/meeting', { channel: 'lab', agents: ['dev'], hold: true })).room;
const A = await room('qa');
const B = await room('ops');
ok(!!P?.id && (await deskNow('dev'))?.hidden === true && J(await parts(A.m)) === '["qa"]' && J(await parts(B.m)) === '["ops"]', 'the fixture: qa in a meeting with a window, dev, hidden, in one with none, ops in a third');
await offers(B.m, [['Qa (qa) · new session', false], ['Dev (dev) · new session', false]], 'both agents that are in another meeting, each as a new session');
ok(await B.m.evalJs(`!document.querySelector('.m-add').disabled && /joins here with a new session/.test(document.querySelector('.m-add').title)`), 'the list can be used, and its hover says what a choice does');
writeFileSync(CTL, J({ seats: false }));
await offers(B.m, [['Qa (qa) · computer needs an update', true], ['Dev (dev) · computer needs an update', true]], 'when their computer cannot make one, they are listed with why and cannot be chosen');
await B.m.shot(`${shots}/add-refused.png`, '.m-head', { scale: 2 }).catch(() => {});
writeFileSync(CTL, '{}');
await offers(B.m, [['Qa (qa) · new session', false], ['Dev (dev) · new session', false]], 'and can be again when it can');

console.log('\nthe one with a window, chosen');
const w1 = work().length;
await choose(B.m, 'qa', 2);
await waited(B.m, `[...document.querySelectorAll('.m-part')].map((n) => n.dataset.forAgent).join() === 'ops,qa-2'`, 'a second session of it joins this room');
await until(async () => (await deskNow('qa-2'))?.hosted?.live);
await sleep(700);
const seats = workSince(w1).filter((x) => x.kind === 'seat').map((x) => [x.agent, x.payload.beside.agent, x.payload.session_id ?? null]);
ok(J(seats) === J([['qa-2', 'qa', null]]), 'its host was asked for one, though it was chosen twice in one breath', J(seats));
ok(workSince(w1).every((x) => !['bind', 'unbind', 'reopen'].includes(x.kind)), 'and nothing was moved, closed or reopened', J(workSince(w1).map((x) => x.kind)));
ok((await notes(B.m)).some((n) => /is in another meeting room, so this room has a new session of it \(qa-2\)\. The one there carries on\./.test(n)), 'the room says so', J(await notes(B.m)));
ok(J(await parts(A.m)) === '["qa"]', 'the first room still holds its first', J(await parts(A.m)));
await offers(B.m, [['Dev (dev) · new session', false]], 'the agent is not offered again while a session of it is here');
ok(!!(await until(async () => J((await meetingNow(B.id))?.agents.slice().sort()) === '["ops","qa-2"]')), 'and the board\'s record of the room has it', J((await meetingNow(B.id))?.agents));
await offers(A.m, [['Dev (dev) · new session', false], ['Ops (ops) · new session', false]], 'from the first room, the others, and not the agent\'s own second session');

console.log('\neach room speaks to its own session');
await say(B.m, 'for the second room');
await waited(B.m, `[...document.querySelectorAll('.t-assistant')].some((n) => /qa-2 heard: for the second room/.test(n.textContent))`, 'the new session answers in the second room');
await say(A.m, 'for the first room');
await waited(A.m, `[...document.querySelectorAll('.t-assistant')].some((n) => /qa heard: for the first room/.test(n.textContent))`, 'the first one answers in the first');
ok(!(await A.m.evalJs(`document.querySelector('#floor-panel').innerText`)).includes('for the second room'), 'and hears nothing of the second');

console.log('\nthe one with no window, chosen');
writeFileSync(CTL, J({ seatSlow: 4000 }));
await choose(B.m, 'dev');
await waited(B.m, `[...document.querySelectorAll('.m-part')].map((n) => n.dataset.forAgent).join() === 'ops,qa-2,dev-2'`, 'a second session of it joins too');
const early = await until(async () => { const d = await deskNow('dev-2'); const has = (await meetingNow(B.id))?.agents.includes('dev-2'); return d?.hosted ? 'seated first' : has ? 'saved' : null; }, 6000);
ok(early === 'saved', 'and is in the board\'s record of the room before its computer has started it', String(early));
writeFileSync(CTL, '{}');
ok(J((await meetingNow(P.id))?.agents) === '["dev"]', 'and the meeting it was in is as it was', J(await meetingNow(P.id)));
await waited(B.m, `document.querySelector('.m-add').disabled && /in this room, in a window of its own, or another operator’s/.test(document.querySelector('.m-add').title)`, 'with nobody left to add, the list says so');

console.log('\nthe second meeting, ended');
await until(async () => (await deskNow('dev-2'))?.hosted?.live);
await sleep(500);
age('qa-2'); age('dev-2');
const w2 = work().length;
await B.m.click('[data-act="m-end"]');
const shut = await until(() => { const u = workSince(w2).filter((x) => x.kind === 'unbind').map((x) => x.agent).sort(); return u.length >= 2 ? u : null; }, 15000);
ok(J(shut) === J(['dev-2', 'qa-2']), 'closes the two new sessions and no other', J(workSince(w2).map((x) => [x.kind, x.agent])));
ok(J(await parts(A.m)) === '["qa"]' && !!(await deskNow('qa'))?.hosted?.live && J((await meetingNow(P.id))?.agents) === '["dev"]', 'both first meetings carry on');
await offers(A.m, [['Dev (dev) · new session', false], ['Ops (ops)', false]], 'and Add in the first offers the agent that is free again as itself');

console.log(fails ? `\nFAIL · ${fails} of ${total} red` : `\nPASS · ${total} of ${total}`);
process.exit(fails ? 1 : 0);
