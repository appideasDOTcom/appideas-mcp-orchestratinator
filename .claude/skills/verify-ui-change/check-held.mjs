#!/usr/bin/env node
/**
 * Several messages held behind what a desk is asking (OR-226), on a seeded
 * desk (seed-desk.mjs).
 *
 *   PORT=8936 CDP=9286 .claude/skills/verify-ui-change/run-check-held.sh "$PWD"
 *
 * desktop-dev saw it on 0.20.6 and on bbe3281: two messages sent while a
 * desk asked a permission, each answered held, and the panel drew ONE held
 * row, the second. The board kept one delivery note a desk, so the second
 * note took the first's place. Typed in the panel's own box it was worse:
 * the first lost its note, its 30 s clock ran, and it read "not recorded —
 * send again" while the host held it. Here: two from another window (the
 * host's notes alone), then two typed in the box and left 32 s. About 60 s.
 * SHOTS=<dir> keeps pictures of the two held rows, light and dark.
 */
import { open } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8936';
const CH = process.argv[3] ?? 'lab';
const AG = process.argv[4] ?? 'bo';
const KEY = process.argv[5] ?? 'k';
const HOSTID = process.argv[6] ?? 'h1';
const SID = `sess-${AG}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let bad = 0;
const ok = (cond, label, seen) => { console.log(`  ${cond ? '✓' : '✗'} ${label}${!cond && seen !== undefined ? `  (saw ${JSON.stringify(seen)})` : ''}`); if (!cond) bad++; };
const stopped = (e) => { bad++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`FAIL · ${bad} of the held-messages checks`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);

const hostEvents = (events) => fetch(`${base}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: HOSTID, events }) }).then((r) => r.json());
const work = () => fetch(`${base}/api/host/work?host_id=${HOSTID}`, { headers: { 'x-orchestratinator-key': KEY } }).then((r) => r.json()).then((b) => b.work ?? []);
const deskNow = async () => (await (await fetch(`${base}/api/floor`)).json()).channels.find((c) => c.channel === CH)?.desks.find((d) => d.agent === AG);
const held = (text) => ({ type: 'delivery', channel: CH, agent: AG, state: 'queued', text, held: 'asking' });
const turn = (uuid, text) => ({ type: 'turn', channel: CH, agent: AG, session_id: SID, role: 'user', at: new Date().toISOString(), uuid, text });
const notes = (d) => [...(d?.delivery_earlier ?? []), d?.delivery].filter(Boolean).map((n) => n.text);

await work();
const page = await open({ base, view: 'floor' });
await page.resize(1500, 1000);
await page.evalJs(`window.floorOpenDesk(${JSON.stringify(CH)}, ${JSON.stringify(AG)})`);
await page.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === ${JSON.stringify(AG)}`);
const bubbles = () => page.evalJs(`[...document.querySelectorAll('#p-turns .t-pending')].map((p) => ({ body: p.querySelector('.t-body')?.textContent ?? '', note: p.querySelector('.t-who')?.textContent ?? '', cls: p.className }))`);
const count = (n) => page.waitFor(`document.querySelectorAll('#p-turns .t-pending').length === ${n}`, { timeout: 8000 }).catch(() => {});
const say = (text) => page.evalJs(`(() => { const ta = document.querySelector('#p-text'); ta.value = ${JSON.stringify(text)}; ta.dispatchEvent(new Event('input', { bubbles: true })); ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);

console.log('\ntwo messages another window sent while the desk asks');
await hostEvents([held('First, sent while it asks.')]);
await hostEvents([held('Second, sent while it asks.')]);
let d = await deskNow();
ok(d?.delivery?.text === 'Second, sent while it asks.', 'the desk\'s note is still the newest one, as a phone reads it', d?.delivery);
ok(JSON.stringify(notes(d)) === JSON.stringify(['First, sent while it asks.', 'Second, sent while it asks.']), 'and the one before it still stands beside it, oldest first', notes(d));
await count(2);
let b = await bubbles();
console.log('==', JSON.stringify(b));
ok(b.length === 2 && b[0].body === 'First, sent while it asks.' && b[1].body === 'Second, sent while it asks.', 'both held messages are drawn, in the order they were sent', b);
ok(b.length === 2 && b.every((x) => /held/.test(x.note) && /\bt-mine\b/.test(x.cls) && /\bqueued\b/.test(x.cls)), 'each as a held message of the viewer\'s own', b);
if (process.env.SHOTS) {
  for (const s of ['light', 'dark']) { await page.scheme(s); await sleep(300); await page.shot(`${process.env.SHOTS}/or226-two-held-${s}.png`, '#p-turns').catch(() => {}); }
  await page.scheme('');
}
// A panel opened after both were sent learns both from the stream's first words.
await page.evalJs(`document.querySelector('#floor-panel [data-act="close-panel"]')?.click()`);
await sleep(400);
await page.evalJs(`window.floorOpenDesk(${JSON.stringify(CH)}, ${JSON.stringify(AG)})`);
await page.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === ${JSON.stringify(AG)}`);
await count(2);
b = await bubbles();
ok(b.length === 2 && b[0].body === 'First, sent while it asks.', 'a panel opened afterwards draws both too', b);

await hostEvents([turn('held-u1', 'First, sent while it asks.')]);
await count(1);
b = await bubbles(); d = await deskNow();
ok(b.length === 1 && b[0].body === 'Second, sent while it asks.' && JSON.stringify(notes(d)) === JSON.stringify(['Second, sent while it asks.']), 'the first, recorded, goes; the second is still held', { b, notes: notes(d) });
await hostEvents([turn('held-u2', 'Second, sent while it asks.')]);
await count(0);
b = await bubbles(); d = await deskNow();
ok(b.length === 0 && notes(d).length === 0, 'and the second, recorded, leaves nothing held', { b, notes: notes(d) });

console.log('\ntwo typed in the panel\'s own box');
await say('typed one');
await count(1);
await work();
await hostEvents([held('typed one')]);
await say('typed two');
await count(2);
await work();
await hostEvents([held('typed two')]);
await page.waitFor(`[...document.querySelectorAll('#p-turns .t-pending')].every((p) => /held/.test(p.textContent))`, { timeout: 8000 }).catch(() => {});
b = await bubbles();
ok(b.length === 2 && b[0].body === 'typed one' && b[1].body === 'typed two' && b.every((x) => /held/.test(x.note)), 'both read held, once each', b);
await sleep(32_000);
b = await bubbles();
console.log('== 32 s on:', JSON.stringify(b));
ok(b.length === 2 && b.every((x) => /held/.test(x.note) && !/not recorded/.test(x.note)), 'past 30 s the first still reads held, not "not recorded — send again"', b);
await hostEvents([turn('held-u3', 'typed one')]);
await count(1);
await hostEvents([turn('held-u4', 'typed two')]);
await count(0);
b = await bubbles(); d = await deskNow();
ok(b.length === 0 && notes(d).length === 0, 'recorded in turn, both go and nothing is left held', { b, notes: notes(d) });

await page.close();
console.log(bad ? `FAIL · ${bad} of the held-messages checks` : 'PASS · every held-messages check');
process.exit(bad ? 1 : 0);
