#!/usr/bin/env node
/**
 * A second message sent behind one whose file is still on its way (0.19.7,
 * item 4), on a seeded desk (seed-desk.mjs), through the page's own box.
 *
 *   node --experimental-websocket .claude/skills/verify-ui-change/check-file-wait.mjs http://localhost:8905 [channel] [agent] [key] [seed-host-id]
 *
 * desktop-windows saw it on 0.19.5: three 12 MB files, then a message 11 s
 * later, and the second bubble said "not recorded — send again" at 30 s
 * while the host held both and delivered them in order. The board keeps one
 * delivery note a desk, so the second message had none of its own and its
 * page clock ran out. Here: the first message's note says it waits for its
 * file, the second waits 35 s past its send and must still be "sending…";
 * then the first is recorded, the note goes, and the second's clock runs
 * from there, so 31 s later with nothing recorded it is "not recorded".
 * About 80 s, most of it the page's own 30 s clock (SENDING_GRACE_MS).
 */
import { open } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8905';
const CH = process.argv[3] ?? 'lab';
const AG = process.argv[4] ?? 'bo';
const KEY = process.argv[5] ?? 'k';
const HOSTID = process.argv[6] ?? 'h1';
const SID = `sess-${AG}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let bad = 0;
const ok = (cond, label, seen) => { console.log(`  ${cond ? '✓' : '✗'} ${label}${!cond && seen !== undefined ? `  (saw ${JSON.stringify(seen)})` : ''}`); if (!cond) bad++; };
const stopped = (e) => { bad++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`FAIL · ${bad} of the file-wait checks`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);

const hostEvents = (events) => fetch(`${base}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: HOSTID, events }) }).then((r) => r.json());
const work = () => fetch(`${base}/api/host/work?host_id=${HOSTID}`, { headers: { 'x-orchestratinator-key': KEY } }).then((r) => r.json()).then((b) => b.work ?? []);

const fl = await (await fetch(`${base}/api/floor`)).json();
const desk = fl.channels.find((c) => c.channel === CH)?.desks.find((d) => d.agent === AG);
ok(desk?.hosted?.host_id === HOSTID && fl.hosts?.find((h) => h.host_id === HOSTID)?.uploads === true, 'the fixture: a desk whose host fetches attachments');
await work();

const page = await open({ base, view: 'floor' });
await page.resize(1500, 1000);
await page.evalJs(`window.floorOpenDesk(${JSON.stringify(CH)}, ${JSON.stringify(AG)})`);
await page.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === ${JSON.stringify(AG)}`);
await page.waitFor(`!document.querySelector('#floor-panel [data-act="attach-file"]')?.disabled`, { timeout: 8000 }).catch(() => {});

const say = (text) => page.evalJs(`(() => { const ta = document.querySelector('#p-text'); ta.value = ${JSON.stringify(text)}; ta.dispatchEvent(new Event('input', { bubbles: true })); ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return 1; })()`);
const bubbles = () => page.evalJs(`[...document.querySelectorAll('#p-turns .t-pending')].map((p) => ({ body: p.querySelector('.t-body')?.textContent ?? '', note: p.textContent }))`);
const noteOf = (list, words) => list.find((b) => b.body === words)?.note ?? null;

// The first message, with a file.
await page.evalJs(`(() => { const i = document.querySelector('#floor-panel .p-file'); const d = new DataTransfer(); d.items.add(new File(['x'.repeat(2000)], 'big.log', { type: 'text/plain' })); i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
await page.waitFor(`document.querySelector('#floor-panel .att-chip.ready')`, { timeout: 8000 }).catch(() => {});
await say('first, with its file');
await page.waitFor(`document.querySelectorAll('#p-turns .t-pending').length === 1`, { timeout: 8000 }).catch(() => {});
const first = (await work()).find((x) => x.kind === 'chat')?.payload;
ok(first?.text === 'first, with its file' && first.files?.length === 1, 'the host is handed the first message and its file', first);
// The host has it and waits for the file (0.19.5's C1 note).
await hostEvents([{ type: 'delivery', channel: CH, agent: AG, state: 'queued', text: 'first, with its file', held: false, waits: 'file' }]);
await page.waitFor(`[...document.querySelectorAll('#p-turns .t-pending')].some((p) => /its file has arrived/.test(p.textContent))`, { timeout: 8000 }).catch(() => {});

// The second, 2 s later, words only.
await sleep(2000);
await say('second, behind it');
await page.waitFor(`document.querySelectorAll('#p-turns .t-pending').length === 2`, { timeout: 8000 }).catch(() => {});
const second = (await work()).find((x) => x.kind === 'chat')?.payload;
ok(second?.text === 'second, behind it', 'the host is handed the second message too', second);
const t0 = Date.now();
await sleep(35_000);
let b = await bubbles();
console.log(`== ${Math.round((Date.now() - t0) / 1000)} s after the second, the file still coming:`, JSON.stringify(b));
ok(/its file has arrived/.test(noteOf(b, 'first, with its file') ?? ''), 'the first says it goes once its file has arrived', b);
ok(/sending/.test(noteOf(b, 'second, behind it') ?? '') && !/not recorded/.test(noteOf(b, 'second, behind it') ?? ''), 'the second, past 30 s, is still sending and not "not recorded — send again": its clock waits while the file comes', b);

// The file arrives and the first is typed: its turn retires its note.
await hostEvents([{ type: 'turn', channel: CH, agent: AG, session_id: SID, role: 'user', at: new Date().toISOString(), uuid: 'fw-u1', text: 'first, with its file' }]);
await page.waitFor(`document.querySelectorAll('#p-turns .t-pending').length === 1`, { timeout: 8000 }).catch(() => {});
const t1 = Date.now();
await sleep(5000);
b = await bubbles();
ok(b.length === 1 && /sending/.test(noteOf(b, 'second, behind it') ?? ''), 'once the first is recorded the second is still sending, not called lost for the time it waited', b);
// Nothing records the second: its clock now runs, from when the note went.
await sleep(Math.max(0, 31_000 - (Date.now() - t1)));
b = await bubbles();
console.log(`== ${Math.round((Date.now() - t1) / 1000)} s after the note went, nothing recorded:`, JSON.stringify(b));
ok(/not recorded/.test(noteOf(b, 'second, behind it') ?? ''), 'and 30 s after the note went, with nothing recorded, it says so: the clock was held, not stopped for good', b);

// A message of files alone that another window sent, its file on its way
// (P14, 0.19.8): the host names its note by the first file's `<id>/<name>`
// (heldNoteText). This page sent no such message, so it draws the note's
// own bubble: the file, not its id.
await hostEvents([{ type: 'delivery', channel: CH, agent: AG, state: 'queued', text: 'a1b2c3d4e5f60718293a4b5c/shot.png', held: false, waits: 'file' }]);
await page.waitFor(`[...document.querySelectorAll('#p-turns .t-pending')].some((p) => /its file has arrived/.test(p.textContent))`, { timeout: 8000 }).catch(() => {});
const other = await page.evalJs(`[...document.querySelectorAll('#p-turns .t-pending')].filter((p) => /its file has arrived/.test(p.textContent)).map((p) => ({ body: p.querySelector('.t-body')?.textContent ?? null, files: [...p.querySelectorAll('.t-file')].map((f) => f.textContent) }))`);
ok(other.length === 1 && other[0].body === null && JSON.stringify(other[0].files) === JSON.stringify(['PNGshot.png']), 'another window\'s files-only message, waiting on its file, is drawn as the file, not as <id>/<name>', other);
await page.shot(`${process.env.SHOTS ?? '/tmp'}/file-wait-other.png`, '#p-turns').catch(() => {});

await page.close();
console.log(bad ? `FAIL · ${bad} of the file-wait checks` : 'PASS · every file-wait check');
process.exit(bad ? 1 : 0);
