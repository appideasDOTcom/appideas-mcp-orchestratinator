#!/usr/bin/env node
/**
 * A meeting's lead (0.17.14; costmo's word and flag, site-designer's
 * PROPOSAL v1 §2 and §6), on a throwaway server with seed-meeting.mjs's
 * floor and host, in a room of Bo, Cy and Dee:
 *   - the room head's select reads "No lead", muted, and nobody wears the flag;
 *   - choosing Cy: the select reads "⚑ Lead: Cy" in the accent, Cy's card
 *     carries the flag and LEAD, Cy's To chip the flag, the board says Cy
 *     leads, and the room says "Cy leads this meeting…";
 *   - Bo's question for the operator (a host's AskUserQuestion) never stands
 *     in the room: the room says it went to Cy, and Bo's host was handed the
 *     deny while Cy's was handed the question;
 *   - the lead changed from somewhere else (a phone): the window follows it;
 *   - No lead: the flag goes, and the room says questions come to you;
 *   - the floor's head (Needs you … Meetings) sticks under the top bar when
 *     the page scrolls, and the floor chips under it scroll away.
 *
 *   run-check-meeting-lead.sh <dir>
 *
 * Every assertion reads the page, the board's payload or what the host was
 * handed (work.jsonl).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { open, attach } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:9031';
const shots = process.argv[3] ?? '/tmp';
const WORK = process.argv[4];
const CTL = process.argv[5];
const setCtl = (o) => { if (CTL) writeFileSync(CTL, JSON.stringify(o)); };
const KEY = 'k';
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
const work = () => readFileSync(WORK, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const post = (path, body, headers = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then((r) => r.json());
const hostEvents = (events) => post('/api/host/events', { host_id: 'h1', events }, { 'x-orchestratinator-key': KEY });
const floorNow = async () => (await fetch(`${base}/api/floor`)).json();
const until = async (fn, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const v = await fn(); if (v) return v; } return null; };
const isMeeting = (u) => u.includes('meeting=');

const made = await post('/api/floor/meeting', { channel: 'lab', agents: ['bo', 'cy', 'dee'], hold: true });
const id = made.room?.id;
ok(Number.isInteger(id), 'the fixture: a meeting of Bo, Cy and Dee', JSON.stringify(made).slice(0, 160));
const floor = await open({ base, view: 'floor', floor: 'lab' });
await floor.resize(1400, 900);
await floor.waitFor(`!!document.querySelector('svg.room[data-channel="lab"] .meetBox[data-meeting="${id}"]')`, { timeout: 10000 });
await floor.press(`svg.room .meetBox[data-meeting="${id}"] .meetLabel`);
const m = await attach((u) => isMeeting(u) && u.includes(`meeting=${id}`), { timeout: 8000 });
await m.resize?.(1200, 900);
await m.waitFor(`document.querySelectorAll('.m-part').length === 3`, { timeout: 10000 });
const sel = () => m.evalJs(`JSON.stringify((() => { const s = document.querySelector('.m-lead-pick'); return s ? { text: s.selectedOptions[0]?.textContent, on: s.classList.contains('on'), disabled: s.disabled, colour: getComputedStyle(s).color, opts: [...s.options].map((o) => o.textContent) } : null; })())`).then(JSON.parse);
const flags = () => m.evalJs(`JSON.stringify({ cards: [...document.querySelectorAll('.m-part')].filter((p) => p.querySelector('.m-lead')).map((p) => p.dataset.forAgent), chips: [...document.querySelectorAll('.m-to .m-to-one')].filter((c) => c.querySelector('.m-leadGlyph')).map((c) => c.dataset.agent) })`).then(JSON.parse);
// The lead control's face (0.17.15, site-designer's §3): its box, its words
// and its colour, beside End meeting's height.
const face = () => m.evalJs(`JSON.stringify((() => { const f = document.querySelector('.m-leadslot .m-lead-face'); const e = document.querySelector('[data-act="m-end"]'); const s = document.querySelector('.m-lead-pick'); if (!f) return null; const r = f.getBoundingClientRect(); const sr = s?.getBoundingClientRect(); return { w: +r.width.toFixed(1), h: +r.height.toFixed(1), endH: +e.getBoundingClientRect().height.toFixed(1), text: f.textContent.trim(), flag: !!f.querySelector('svg'), on: f.classList.contains('on'), colour: getComputedStyle(f).color, accent: getComputedStyle(document.body).getPropertyValue('--accent').trim(), selOpacity: s ? getComputedStyle(s).opacity : null, covers: !!sr && Math.abs(sr.width - r.width) < 1.5 && Math.abs(sr.height - r.height) < 1.5 }; })())`).then(JSON.parse);
const notes = () => m.evalJs(`JSON.stringify([...document.querySelectorAll('#p-turns .m-note .t-text')].map((n) => n.textContent))`).then(JSON.parse);
// The floor's meeting box and the Meetings window show the lead and never
// set it (site-designer's v1.1): the flag before the lead desk's name, and
// "⚑ <name> leads" on the meeting's row.
const plateFlags = () => floor.evalJs(`JSON.stringify((() => { const box = document.querySelector('svg.room[data-channel="lab"] .meetBox[data-meeting="${id}"]')?.getBoundingClientRect(); return [...document.querySelectorAll('svg.room[data-channel="lab"] .plate')].filter((p) => p.querySelector('.plateLead')).map((p) => { const f = p.querySelector('.plateLead').getBoundingClientRect(); const n = p.querySelector('.plateName').getBoundingClientRect(); return { agent: p.dataset.agent, before: f.right <= n.left + 1, inBox: !!box && f.left >= box.left && n.right <= box.right, ratio: +(f.height / n.height).toFixed(2), foot: +(n.bottom - f.bottom).toFixed(1) }; }); })())`).then(JSON.parse);
const lw = await open({ base: `${base}/?meetings=1`, ready: `!!document.querySelector('#listwin .lw-mrow')` });
const lwLead = () => lw.evalJs(`JSON.stringify([...document.querySelectorAll('#listwin .lw-mrow:not(.past) .lw-lead')].map((x) => x.textContent.trim()))`).then(JSON.parse);
const pick = (v) => m.evalJs(`(() => { const s = document.querySelector('.m-lead-pick'); s.value = ${JSON.stringify(v)}; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);

console.log('\nno lead');
let s0 = await sel();
ok(s0?.text === 'No lead' && !s0.on && !s0.disabled, 'the head\'s select reads "No lead", not in the accent', JSON.stringify(s0));
ok(JSON.stringify(s0?.opts.slice(0, 3)) === '["Bo","Cy","Dee"]' && s0.opts.at(-1) === 'No lead', 'its options: each participant by name, then No lead', JSON.stringify(s0?.opts));
let f0 = await flags();
ok(!f0.cards.length && !f0.chips.length, 'nobody wears the flag', JSON.stringify(f0));
const fc0 = await face();
ok(!!fc0 && fc0.flag && fc0.text === '' && Math.abs(fc0.w - fc0.h) < 1.5 && Math.abs(fc0.h - fc0.endH) < 1.5, 'the lead control is the flag alone, in a square the height of End meeting (0.17.15)', JSON.stringify(fc0));
ok(!!fc0 && fc0.selOpacity === '0' && fc0.covers, 'and the select lies over it, unseen, the size of the face, so a click opens the platform\'s own list', JSON.stringify(fc0));

console.log('\nCy leads');
await pick('cy');
const s1 = await until(async () => { const v = await sel(); return v?.text === '⚑ Lead: Cy' && v.on ? v : null; });
ok(!!s1, 'the select reads "⚑ Lead: Cy", in the accent', JSON.stringify(await sel()));
const f1 = await until(async () => { const v = await flags(); return v.cards.join() === 'cy' && v.chips.join() === 'cy' ? v : null; });
ok(!!f1, 'Cy\'s card carries the flag and LEAD, and its To chip the flag', JSON.stringify(await flags()));
const card1 = JSON.parse(await m.evalJs(`JSON.stringify((() => { const p = document.querySelector('.m-part[data-for-agent="cy"]'); const l = p?.querySelector('.m-lead'); const b = p?.querySelector('b'); return { text: l?.textContent ?? null, label: l?.querySelector('svg')?.getAttribute('aria-label') ?? null, before: !!l && !!b && l.getBoundingClientRect().right <= b.getBoundingClientRect().left + 1 }; })())`));
ok(card1.text === '' && card1.label === 'Lead' && card1.before, 'the card carries the flag alone, before the name, as the floor\'s plate does: no word (costmo, 0.17.15)', JSON.stringify(card1));
const fc1 = await until(async () => { const v = await face(); return v?.on && v.text === 'Cy' ? v : null; });
ok(!!fc1 && fc1.flag && fc1.w <= 160 && Math.abs(fc1.h - fc1.endH) < 1.5, 'the lead control is the flag and "Cy", the height of End meeting, no wider than 160', JSON.stringify(await face()));
ok(!!fc1 && !!fc0 && fc1.colour !== fc0.colour, 'in the accent, where No lead was muted', JSON.stringify([fc0?.colour, fc1?.colour]));
ok((await floorNow()).meetings.find((x) => x.id === id)?.lead?.agent === 'cy', 'the board says Cy leads');
const pf1 = await until(async () => { const v = await plateFlags(); return v.length === 1 && v[0].agent === 'cy' ? v : null; });
ok(!!pf1, 'on the floor, the flag stands on Cy\'s nameplate in the meeting\'s box, and nobody else\'s', JSON.stringify(await plateFlags()));
ok(!!pf1?.[0]?.before && !!pf1?.[0]?.inBox, 'before the name, and inside the box', JSON.stringify(pf1));
ok(!!pf1?.[0] && pf1[0].ratio <= 0.7, 'the flag is the name\'s cap height, not taller than the name (costmo, 0.17.15: "They should match size")', JSON.stringify(pf1));
ok(!!await until(async () => (await lwLead()).join() === 'Cy leads'), 'the Meetings window\'s row says "⚑ Cy leads"', JSON.stringify(await lwLead()));
await floor.shot(`${shots}/lead-floor.png`, null, { scale: 1 }).catch(() => {});
await lw.shot(`${shots}/lead-meetings.png`, null, { scale: 1 }).catch(() => {});
ok(!!await until(async () => (await notes()).some((t) => /^Cy leads this meeting\. Questions for you go to Cy first\.$/.test(t)), 10000), 'the room says Cy leads, and that questions go to Cy first', JSON.stringify(await notes()));
// Each desk's own copy of that is chat work for its host (a <meeting-lead>
// block, filed as a context line, as a real host files it), and since
// 0.19.11 (#14333) the board serves none of them to a person's view.
const told = await until(() => { const n = work().filter((x) => x.kind === 'chat' && /^<meeting-lead>/.test(String(x.payload?.text ?? '').trim())).length; return n >= 3 ? n : null; }, 10000);
ok(!!told, 'the fixture: each desk is told who leads, as chat work for its host', String(told));
ok(!((await (await fetch(`${base}/api/floor/meeting/turns?id=${id}`)).json()).rows ?? []).some((t) => t.tool_name === 'meeting-lead'), 'and /api/floor/meeting/turns serves none of those notices');
ok(!await m.evalJs(`[...document.querySelectorAll('#p-turns .t-context')].some((n) => /meeting-lead|leads this meeting\. Send questions/.test(n.textContent))`), 'and the room\'s transcript draws none of them');
await m.shot(`${shots}/lead-set.png`, null, { scale: 1 }).catch(() => {});

console.log('\nBo asks the operator a question');
let w0 = work().length;
await hostEvents([{ type: 'ask', channel: 'lab', agent: 'bo', session_id: 'sess-bo', request_id: 'lead-q1', kind: 'question', tool: 'AskUserQuestion', summary: 'a question',
  tool_input: { questions: [{ header: 'Ship', question: 'Ship it today?', options: [{ label: 'Yes' }, { label: 'No' }] }] } }]);
ok(!!await until(async () => (await notes()).some((t) => t === 'Bo\'s question for you went to Cy.'), 10000), 'the room says Bo\'s question went to Cy', JSON.stringify(await notes()));
ok(!await m.evalJs(`!!document.querySelector('.m-alert[data-for-agent="bo"] .p-alert')`), 'and no prompt stands for Bo in the room');
const handed = await until(async () => { const w = work().slice(w0); return w.some((x) => x.kind === 'permission' && x.agent === 'bo') && w.some((x) => x.kind === 'chat' && x.agent === 'cy' && /Ship it today\?/.test(x.payload?.text ?? '')) ? w : null; });
ok(!!handed, 'Bo\'s host was handed the deny, and Cy\'s the question', JSON.stringify(work().slice(w0).map((x) => [x.kind, x.agent])));

console.log('\nthe lead changed from a phone');
// The desks stay silent this time, so the floor redraws for the lead alone.
setCtl({ silent: ['meeting-lead'] });
await post('/api/floor/meeting/lead', { id, agent: 'dee' });
ok(!!await until(async () => (await sel())?.text === '⚑ Lead: Dee' && (await flags()).cards.join() === 'dee', 10000), 'the window follows: Dee wears the flag', JSON.stringify([await sel(), await flags()]));
ok(!!await until(async () => (await notes()).some((t) => /^Dee leads this meeting/.test(t)), 10000), 'and says Dee leads', JSON.stringify(await notes()));
ok(!!await until(async () => { const v = await plateFlags(); return v.length === 1 && v[0].agent === 'dee'; }), 'the floor\'s flag moves to Dee', JSON.stringify(await plateFlags()));
ok(!!await until(async () => (await lwLead()).join() === 'Dee leads'), 'and the Meetings row says Dee leads', JSON.stringify(await lwLead()));
setCtl({});

console.log('\nno lead again');
await pick('-none-');
ok(!!await until(async () => { const v = await sel(); return v?.text === 'No lead' && !v.on; }), 'the select reads No lead', JSON.stringify(await sel()));
ok(!!await until(async () => { const v = await flags(); return !v.cards.length && !v.chips.length; }), 'and nobody wears the flag', JSON.stringify(await flags()));
ok(!!await until(async () => (await notes()).some((t) => t === 'This meeting has no lead. Questions come to you.'), 10000), 'the room says questions come to you', JSON.stringify(await notes()));
ok((await floorNow()).meetings.find((x) => x.id === id)?.lead === null, 'the board has no lead');
ok(!!await until(async () => !(await plateFlags()).length && !(await lwLead()).length), 'and the floor and the Meetings window show no flag', JSON.stringify([await plateFlags(), await lwLead()]));

// L3 of QA's 0.17.14 review: a choice made on the focused select keeps
// keyboard focus there (it was rebuilt, and focus fell to the body within
// 50 ms, for three polls).
console.log('\nfocus stays on the lead select after a choice');
// The room's window to the front: behind the Meetings window it is a hidden
// page, which draws nothing, so neither fault could be seen (both rows read
// green at 72be6cd until this line).
await m.front();
ok(await m.evalJs('document.visibilityState') === 'visible', 'the fixture: the room\'s window is the visible page');
const ae = () => m.evalJs(`(() => { const a = document.activeElement; return a?.classList?.contains('m-lead-pick') ? 'lead' : (a?.tagName ?? 'null'); })()`);
await m.evalJs(`(() => { const s = document.querySelector('.m-lead-pick'); s.focus(); s.value = 'bo'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
const focusSeen = [];
for (const end = Date.now() + 5000; Date.now() < end; await sleep(100)) focusSeen.push(await ae());
ok(focusSeen.every((x) => x === 'lead'), 'the select keeps focus through the change and the next polls', JSON.stringify([...new Set(focusSeen)]));
ok((await floorNow()).meetings.find((x) => x.id === id)?.lead?.agent === 'bo' && (await sel())?.text === '⚑ Lead: Bo', 'and the choice took: Bo leads', JSON.stringify(await sel()));
await m.evalJs('document.activeElement?.blur?.(), 1');

// L4: a floor poll asked before a change and answered after it must not
// draw the old lead again (No lead, then Cy for 1.8 s, then No lead).
console.log('\na floor poll in flight does not put the old lead back');
await post('/api/floor/meeting/lead', { id, agent: null });
ok(!!await until(async () => (await sel())?.text === 'No lead', 10000), 'the fixture: no lead, from elsewhere', JSON.stringify(await sel()));
await m.evalJs(`window.__of = window.__of ?? window.fetch; window.__inflight = 0; window.fetch = async (u, o) => { const g = /^\\.\\/api\\/floor(\\?|$)/.test(String(u)) && (!o || !o.method || o.method === 'GET'); if (g) window.__inflight++; try { const r = await window.__of(u, o); if (g) await new Promise((z) => setTimeout(z, 1800)); return r; } finally { if (g) window.__inflight--; } }; 1`);
await m.waitFor('window.__inflight > 0', { timeout: 8000 });
await m.evalJs(`(() => { const s = document.querySelector('.m-lead-pick'); s.value = 'cy'; s.dispatchEvent(new Event('change', { bubbles: true })); window.__t0 = performance.now(); return 1; })()`);
const seenVals = JSON.parse(await m.evalJs(`new Promise((res) => { const out = []; const t = setInterval(() => { out.push(document.querySelector('.m-lead-pick')?.value ?? ''); if (out.length >= 80) { clearInterval(t); res(JSON.stringify(out)); } }, 50); })`));
await m.evalJs('window.fetch = window.__of, 1');
const firstCy = seenVals.indexOf('cy');
ok(firstCy >= 0 && seenVals.slice(firstCy).every((v) => v === 'cy'), 'once Cy is chosen, the select never reads the old lead again', JSON.stringify(seenVals.map((v, i) => (i && seenVals[i - 1] === v ? null : `${i * 50}ms:${v}`)).filter(Boolean)));
ok((await floorNow()).meetings.find((x) => x.id === id)?.lead?.agent === 'cy', 'and the board says Cy leads');
await post('/api/floor/meeting/lead', { id, agent: null });
ok(!!await until(async () => (await sel())?.text === 'No lead', 10000), 'the fixture: no lead again', JSON.stringify(await sel()));

// J5 of QA's re-measure: two choices in quick succession, the first one's
// answer landing last. Only the newest choice's answer counts (m.leadSeq).
console.log('\ntwo quick choices: the second stands');
// Floor polls are held 1.2 s too: the POST's own tick() re-reads the board
// at once, which would hide a wrong lead within one 50 ms sample.
// The board answers each POST with the lead as it stands when it answers,
// which on a local board is often already the second choice; so the first
// answer is replayed as it reads on a slow link: Bo, landing last.
await m.evalJs(`window.__of = window.__of ?? window.fetch; window.__boAt = null; window.fetch = async (u, o) => { const r = await window.__of(u, o); if (/^\\.\\/api\\/floor(\\?|$)/.test(String(u)) && (!o?.method || o.method === 'GET')) await new Promise((z) => setTimeout(z, 1200)); if (String(u).includes('/meeting/lead') && /"agent":"bo"/.test(String(o?.body ?? ''))) { await new Promise((z) => setTimeout(z, 1500)); window.__boAt = performance.now(); return new Response(JSON.stringify({ ok: true, lead: { agent: 'bo', persona: 'Bo' }, rev: 0 }), { status: 200, headers: { 'content-type': 'application/json' } }); } return r; }; 1`);
await m.evalJs(`(() => { const s = document.querySelector('.m-lead-pick'); s.value = 'bo'; s.dispatchEvent(new Event('change', { bubbles: true })); setTimeout(() => { s.value = 'dee'; s.dispatchEvent(new Event('change', { bubbles: true })); }, 100); return 1; })()`);
// Sampled until 600 ms after the late answer has landed (under load it can
// land after any fixed window), and no longer than 15 s.
const twoVals = JSON.parse(await m.evalJs(`new Promise((res) => { const out = []; const t0 = performance.now(); const t = setInterval(() => { out.push(document.querySelector('.m-lead-pick')?.value ?? ''); const now = performance.now(); if ((window.__boAt && now - window.__boAt > 600) || now - t0 > 15000) { clearInterval(t); res(JSON.stringify(out)); } }, 50); })`));
ok(!!await m.evalJs('!!window.__boAt'), 'the fixture: the late answer for Bo landed while the select was watched');
await m.evalJs('window.fetch = window.__of, 1');
const firstDee = twoVals.indexOf('dee');
ok(firstDee >= 0 && twoVals.slice(firstDee).every((v) => v === 'dee'), 'once Dee is chosen, the late answer for Bo does not put Bo back', JSON.stringify(twoVals.map((v, i) => (i && twoVals[i - 1] === v ? null : `${i * 50}ms:${v}`)).filter(Boolean)));
ok((await floorNow()).meetings.find((x) => x.id === id)?.lead?.agent === 'dee', 'and the board says Dee leads');
await post('/api/floor/meeting/lead', { id, agent: null });

console.log('\nthe floor\'s head sticks under the top bar');
await floor.front();
await floor.resize(1200, 560);
await floor.evalJs(`(() => { const d = document.createElement('div'); d.id = 'tall'; d.style.height = '3000px'; document.querySelector('#floor .floor-body').appendChild(d); return 1; })()`);
await sleep(300);
const at = () => floor.evalJs(`JSON.stringify((() => { const bar = document.querySelector('.topbar').getBoundingClientRect(); const head = document.querySelector('#floor > .panel-head').getBoundingClientRect(); const chips = document.querySelector('#floor-pick').getBoundingClientRect(); return { bar: Math.round(bar.bottom), head: Math.round(head.top), chips: Math.round(chips.top), y: Math.round(scrollY) }; })())`).then(JSON.parse);
const a0 = await at();
ok(a0.head > a0.bar, 'before scrolling, the head stands below the top bar', JSON.stringify(a0));
await floor.evalJs('window.scrollTo(0, 1500), 1');
await sleep(300);
const a1 = await at();
ok(a1.y > 1000 && Math.abs(a1.head - a1.bar) <= 1, 'scrolled down, the head stands right under the top bar', JSON.stringify(a1));
ok(a1.chips < a1.head, 'and the floor chips under it have scrolled away', JSON.stringify(a1));
const hit = await floor.evalJs(`(() => { const b = document.querySelector('#needs-btn').getBoundingClientRect(); const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return e?.closest('#needs-btn') ? 'needs' : (e?.className?.baseVal ?? e?.className ?? e?.tagName); })()`);
ok(hit === 'needs', 'and its buttons are on top and can be pressed there', String(hit));
await floor.shot(`${shots}/sticky-head.png`, null, { scale: 1 }).catch(() => {});
await floor.evalJs('window.scrollTo(0, 0), 1');
await sleep(200);
const a2 = await at();
ok(a2.head > a2.bar, 'scrolled back, it is where it was', JSON.stringify(a2));

console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} ✓`}`);
process.exit(fails ? 1 : 0);
