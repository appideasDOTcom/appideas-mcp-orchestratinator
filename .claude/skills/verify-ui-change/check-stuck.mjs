#!/usr/bin/env node
/**
 * Three waits that could fail without a word (0.19.2), on seed-select.mjs's
 * floor and host, where bo's host refuses a new session until told not to:
 *
 *   - New session refused: one line above the message box, with the
 *     computer's reason, within seconds (it was a 2.6 s flash of the Sessions
 *     link up to 90 s later). It stays through polls, leaves the send row on
 *     the panel, goes with ×, and Try again asks the host again and lands;
 *   - the Sessions dialog on a board that never answers: says so at 10 s,
 *     where it said "Reading…" for ever, and Look again works after;
 *   - a History search still running at 8 s says so, goes on past 30 s (where
 *     it gave up), and at 3 minutes says it stopped. The page's clock is
 *     moved for the last two, so the check doesn't sit through them.
 *
 *   run-check-stuck.sh <dir>
 *
 * The silent board is the page's own fetch held until its signal ends it, so
 * the limit being read is the page's.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { open } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8905';
const out = process.argv[3] ?? '/tmp';
const WORK = process.argv[4];
const HOST_JSON = process.argv[5];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
let rows = 0;
const ok = (cond, msg, extra = '') => { rows++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) fails++; };
const stopped = (e) => { rows++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${rows} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const reopens = () => readFileSync(WORK, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((w) => w.kind === 'reopen' && w.agent === 'bo');
const until = async (fn, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const v = await fn(); if (v) return v; } return null; };

const page = await open({ base, view: 'floor', floor: 'alpha' });
await page.resize(1400, 900);
await page.waitFor("document.querySelectorAll('#floor-rooms svg.room').length === 1");
await page.evalJs(`window.__errs = []; addEventListener('error', (e) => __errs.push(String(e.message))); addEventListener('unhandledrejection', (e) => __errs.push(String(e.reason)));
  window.__hold = null; window.__skew = 0;
  { const real = window.fetch; window.fetch = (u, o = {}) => (window.__hold && String(u).includes(window.__hold)
      ? new Promise((_, no) => o.signal?.addEventListener('abort', () => no(o.signal.reason)))
      : window.__searching && String(u).includes('history/search?') ? Promise.resolve(new Response(JSON.stringify({ query: 'widget', deep: false, hosts: [{ host_id: 'h1', name: 'testbox', live: true, at: null }], rows: window.__rows ?? [], done: false }), { headers: { 'content-type': 'application/json' } }))
      : window.__searching && String(u).includes('history/search') ? Promise.resolve(new Response(JSON.stringify({ ok: true, id: 'q1', query: 'widget' }), { headers: { 'content-type': 'application/json' } }))
      : real(u, o)); }
  { const now = Date.now.bind(Date); Date.now = () => now() + window.__skew; } true`);
const line = () => page.evalJs(`JSON.stringify((() => { const p = document.querySelector('#floor-panel'); const el = p?.querySelector('.p-failed'); if (!el || el.hidden) return null;
  const r = el.getBoundingClientRect(); const t = p.querySelector('#p-text').getBoundingClientRect(); const send = p.querySelector('.p-compose').getBoundingClientRect(); const pr = p.getBoundingClientRect();
  return { text: el.textContent.replace(/\\s+/g, ' ').trim(), above: r.bottom <= t.top + 1, inside: send.bottom <= pr.bottom + 1 && r.left >= pr.left && r.right <= pr.right + 1 }; })())`).then(JSON.parse);
const press = (act) => page.evalJs(`document.querySelector('#floor-panel [data-act="${act}"]').click(); true`);
const newSession = () => page.evalJs(`(async () => { const from = (await (await fetch('./api/floor')).json()).channels.find((c) => c.channel === 'alpha').desks.find((d) => d.agent === 'bo').hosted?.session_id ?? null; const r = await fetch('./api/floor/reopen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'alpha', agent: 'bo', session_id: null }) }); if (!r.ok) return r.status + ' ' + await r.text(); window.floorReopen('alpha', 'bo', null, from); return 'ok'; })()`);

console.log('\na New session its computer refuses');
await page.evalJs(`window.floorOpenDesk('alpha', 'bo'); true`);
await page.waitFor(`!!document.querySelector('#floor-panel #p-text')`);
ok(await line() === null, 'nothing is said before anything is asked');
const t0 = Date.now();
const asked = await newSession();
ok(asked === 'ok', 'the board takes the request', asked);
const said = await until(line, 15_000);
ok(/^Bo's new session didn't start\. Its last conversation is still here\. Its Claude Code is in the middle of a turn\. Try again ×$/i.test(said?.text ?? ''), 'the line says it did not start, and the computer\'s reason', JSON.stringify(said));
ok(Date.now() - t0 < 15_000, `within seconds, not at 90 s: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
ok(said?.above && said?.inside, 'it stands above the message box, with the send row still on the panel', JSON.stringify(said));
await page.shot(`${out}/stuck-panel.png`);
await sleep(6000);
ok((await line())?.text === said?.text, 'still there after three polls');
await press('reopen-dismiss');
ok(await line() === null, '× puts it away');
await sleep(2500);
ok(await line() === null, 'and a poll does not bring it back');

console.log('\nTry again');
await newSession();
await until(line, 15_000);
const before = reopens().length;
writeFileSync(HOST_JSON, JSON.stringify({ refuseReopen: [] }));
await press('reopen-again');
ok(await until(() => reopens().length === before + 1), 'the host is asked again, once', `${reopens().length - before}`);
ok(await until(async () => await line() === null && !(await page.evalJs(`!!document.querySelector('#floor-panel [data-act="to-sessions"] .spin, #floor-panel .p-link.busy')`)), 12_000), 'the desk lands on its new session and the line is gone', JSON.stringify(await line()));
await sleep(2500);
ok(await line() === null, 'and stays gone');

console.log('\nthe next message puts it away');
writeFileSync(HOST_JSON, JSON.stringify({ refuseReopen: ['bo'], delayMs: 300 }));
await newSession();
ok(await until(line, 15_000), 'the fixture: refused again');
const look = JSON.parse(await page.evalJs(`JSON.stringify((() => { const el = document.querySelector('#floor-panel .p-failed'); const s = getComputedStyle(el); const x = el.querySelector('.p-failed-x'); const a = getComputedStyle(x, '::after'); return { border: s.borderTopWidth, bg: s.backgroundColor, alert: !!el.querySelector('.p-alert'), hit: [a.width, a.height] }; })())`));
ok(look.border === '0px' && look.bg === 'rgba(0, 0, 0, 0)' && !look.alert && look.hit.join() === '24px,24px', 'a plain line with a 24px ×, not the red box', JSON.stringify(look));
await page.evalJs(`{ const t = document.querySelector('#floor-panel #p-text'); t.value = 'carry on'; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#floor-panel [data-act="send"]').click(); } true`);
ok(await until(async () => await line() === null, 4000), 'a message sent to the agent puts the line away');

console.log('\na Claude Code that ends as it starts');
writeFileSync(HOST_JSON, JSON.stringify({ dieOnReopen: ['bo'], delayMs: 300 }));
await newSession();
const died = Date.now();
ok(await until(line, 15_000) && /ended \(code 1\): boom\./.test(JSON.stringify(await line())) && !/next message starts/.test(JSON.stringify(await line())), 'the line says it did not start, and how it ended', JSON.stringify(await line()));
ok(Date.now() - died < 15_000, `within seconds, not at 90 s: ${((Date.now() - died) / 1000).toFixed(1)} s`);
writeFileSync(HOST_JSON, JSON.stringify({ refuseReopen: ['bo'], delayMs: 300 }));
await press('reopen-dismiss');

console.log('\nSessions, on a board that does not answer');
const dlg = () => page.evalJs(`document.querySelector('dialog[open]')?.textContent.replace(/\\s+/g, ' ') ?? ''`);
await page.evalJs(`window.__hold = 'api/floor/sessions'; document.querySelector('#floor-panel [data-act="sessions"]').click(); true`);
const s0 = Date.now();
ok(await until(async () => /Reading…/.test(await dlg()), 3000), 'it reads', (await dlg()).slice(0, 200));
ok(await until(async () => /The board isn't answering\. Look again in a moment\./.test(await dlg()), 14_000), `it says the board isn't answering, at ${((Date.now() - s0) / 1000).toFixed(0)} s`, (await dlg()).slice(0, 300));
ok(!/Reading…/.test(await dlg()), 'and no longer says it is reading', (await dlg()).slice(0, 300));
await page.shot(`${out}/stuck-sessions.png`);
await page.evalJs(`window.__hold = null; document.querySelector('dialog[open]').close(); true`);

console.log('\na long History search');
await page.evalJs(`window.__searching = true; openHistory?.(); true`).catch(() => page.evalJs(`document.querySelector('#history-btn, [data-act="history"]').click(); true`));
await page.waitFor(`!!document.querySelector('dialog[open] input[type="search"], dialog[open] #hist-q, dialog[open] input')`);
await page.evalJs(`ui.histForm.query = 'widget'; ui.histForm.q = 'widget'; { const i = document.querySelector('dialog[open] input'); i.value = 'widget'; i.dispatchEvent(new Event('input', { bubbles: true })); } runHistorySearch(); true`);
ok(await until(async () => /Searching/.test(await dlg()), 3000), 'it searches', (await dlg()).slice(0, 300));
await page.evalJs('window.__skew = 9000; true');
const looking = async () => (await dlg()).match(/Still looking|Searching/g)?.length ?? 0;
ok(await until(async () => /Still looking\. A long history can take a few minutes\./.test(await dlg()), 3000), 'past 8 s it says it is still looking', (await dlg()).slice(0, 300));
ok(await looking() === 1, 'once: the note above does not say it too', (await dlg()).slice(0, 300));
await page.shot(`${out}/stuck-history.png`);
await page.evalJs('window.__skew = 40000; true');
await sleep(1500);
ok(/Still looking/.test(await dlg()), 'past 30 s it goes on', (await dlg()).slice(0, 300));
await page.evalJs('window.__skew = 190000; true');
ok(await until(async () => /Stopped after 3 minutes\. Nothing found so far\./.test(await dlg()), 4000), 'at 3 minutes it says it stopped with nothing found', (await dlg()).slice(0, 300));
ok(!/Still looking|Searching|matches/.test(await dlg()), 'and nothing about looking, or about nothing matching', (await dlg()).slice(0, 300));
await page.evalJs(`window.__skew = 0; window.__rows = [{ id: 's9', channel: 'alpha', agent: 'bo', title: 'Rename the widget', last_at: '2026-09-20T12:14:00Z', hits: 1, snippets: [{ role: 'assistant', at: '2026-09-20T10:20:00Z', text: 'the widget' }] }]; runHistorySearch(); true`);
await until(async () => /Rename the widget/.test(await dlg()), 3000);
await page.evalJs('window.__skew = 190000; true');
ok(await until(async () => /Stopped after 3 minutes\. These are the matches so far\./.test(await dlg()), 4000), 'stopped with matches, it says those are what it found', (await dlg()).slice(0, 400));

const errs = JSON.parse(await page.evalJs('JSON.stringify(window.__errs)'));
ok(errs.length === 0, 'no page errors', errs.join(' | '));
console.log(`\n${fails ? `FAIL · ${fails} of ${rows} red` : `PASS · ${rows} of ${rows}`}`);
process.exit(fails ? 1 : 0);
