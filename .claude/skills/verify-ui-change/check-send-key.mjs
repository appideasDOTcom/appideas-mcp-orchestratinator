#!/usr/bin/env node
/**
 * A send's key from the board's own page (0.19.11; board.mobile, "A send's
 * key"). A send the board took whose answer is lost on the way back leaves
 * the words in the box, and a second press sent them again: the desk had
 * the message twice. The page now keys the box's message as the phone does
 * (one key for the desk, the trimmed words and the files; kept until the
 * board takes the send; a new one when the box changes).
 *
 *   node --experimental-websocket .claude/skills/verify-ui-change/check-send-key.mjs http://localhost:8905 [out-dir] [channel] [agent] [key] [seed-host-id]
 *
 * The lost answer is staged in the page: `fetch` is wrapped so the chosen
 * /api/floor/chat goes to the board for real and its answer is thrown away
 * ("Failed to fetch", what a cut connection gives). What the desk was handed
 * is read off the host's work queue, the host's own door.
 */
import { open } from './drive.mjs';
import { tmpdir } from 'node:os';

const base = process.argv[2] ?? 'http://localhost:8905';
const out = process.argv[3] ?? tmpdir();
const CH = process.argv[4] ?? 'lab';
const AG = process.argv[5] ?? 'bo';
const KEY = process.argv[6] ?? 'k';
const HOSTID = process.argv[7] ?? 'h1';

let bad = 0;
let rows = 0;
const ok = (cond, label, seen) => { rows++; console.log(`  ${cond ? '✓' : '✗'} ${label}${!cond && seen !== undefined ? `  (saw ${JSON.stringify(seen)})` : ''}`); if (!cond) bad++; };
const stopped = (e) => { bad++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`FAIL · ${bad} of ${rows + 1} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);

const work = () => fetch(`${base}/api/host/work?host_id=${HOSTID}`, { headers: { 'x-orchestratinator-key': KEY } }).then((r) => r.json()).then((b) => b.work ?? []);
const chats = async () => (await work()).filter((x) => x.kind === 'chat').map((x) => x.payload?.text);

const fl = await (await fetch(`${base}/api/floor`)).json();
const desk = fl.channels.find((c) => c.channel === CH)?.desks.find((d) => d.agent === AG);
ok(desk?.hosted?.host_id === HOSTID && fl.capabilities?.includes?.('send_keys') !== false, 'the fixture: a desk its host runs, on a board that keeps send keys', desk?.hosted);
await work(); // whatever the seed queued is not this check's

const page = await open({ base, view: 'floor' });
await page.resize(1400, 950);
await page.evalJs(`(() => {
  window.__sent = [];
  window.__lose = 0;
  const real = window.fetch;
  window.fetch = async (url, init) => {
    if (String(url).includes('/api/floor/chat') && init?.method === 'POST') {
      window.__sent.push(JSON.parse(init.body));
      if (window.__lose > 0) {
        window.__lose--;
        await real(url, init);
        throw new TypeError('Failed to fetch');
      }
    }
    return real(url, init);
  };
  return 1;
})()`);
await page.evalJs(`window.floorOpenDesk(${JSON.stringify(CH)}, ${JSON.stringify(AG)})`);
await page.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === ${JSON.stringify(AG)}`);
await page.waitFor(`!!document.querySelector('#p-text') && !document.querySelector('#floor-panel [data-act="send"]')?.disabled`, { timeout: 8000 });

const typeAndSend = (text) => page.evalJs(`(() => { const ta = document.querySelector('#p-text'); ta.focus(); ta.value = ${JSON.stringify(text)}; ta.dispatchEvent(new Event('input', { bubbles: true })); ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return 1; })()`);
const pressSend = () => page.evalJs(`(() => { document.querySelector('#p-text').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return 1; })()`);
const sent = () => page.evalJs('JSON.stringify(window.__sent)').then(JSON.parse);
const box = () => page.evalJs(`document.querySelector('#p-text')?.value ?? null`);
const waitSent = (n) => page.waitFor(`window.__sent.length >= ${n} && !document.querySelector('#floor-panel [data-act="send"]')?.disabled`, { timeout: 8000 });

// 1. A send taken, its answer lost: the words stay, and a second press
//    carries the same key, so the desk has it once.
await page.evalJs('window.__lose = 1');
await typeAndSend('  once only  ');
await waitSent(1);
ok((await box()) === '  once only  ', 'a send whose answer was lost leaves the words in the box', await box());
await pressSend();
await waitSent(2);
await page.waitFor(`document.querySelector('#p-text')?.value === ''`, { timeout: 8000 }).catch(() => {});
let s = await sent();
ok(typeof s[0]?.key === 'string' && s[0].key.length > 0 && s[0].key.length <= 80, 'the box\'s message carries a key of 1 to 80 characters', s[0]?.key);
ok(s[1]?.key === s[0]?.key, 'and the press after the lost answer carries the same key', s.map((x) => x.key));
const once = await chats();
ok(once.filter((t) => t === 'once only').length === 1 && once.length === 1, 'the desk is handed the message once', once);
ok((await box()) === '', 'and the repeat\'s answer empties the box, as a taken send does', await box());

// 2. The same words again, after the board took them: a new message, a new key.
await typeAndSend('once only');
await waitSent(3);
s = await sent();
ok(s[2]?.key && s[2].key !== s[0].key, 'the same words sent again after a taken send carry a new key', s.map((x) => x.key));
ok((await chats()).length === 1, 'and reach the desk again');

// 3. Lost again, then the words changed before the next press: a new key,
//    so the changed message is not swallowed as a repeat.
await page.evalJs('window.__lose = 1');
await typeAndSend('first words');
await waitSent(4);
await typeAndSend('first words, changed');
await waitSent(5);
s = await sent();
ok(s[4]?.key && s[4].key !== s[3]?.key, 'a box changed after a lost answer carries a new key', s.map((x) => x.key));
const both = await chats();
ok(both.length === 2 && both.includes('first words') && both.includes('first words, changed'), 'and the changed message reaches the desk beside the first', both);

// 4. A refusal keeps the key (as the phone does): stand the host down, press
//    twice, bring it back, press: one message, one key throughout.
await page.evalJs(`(() => { window.__refuse = 2; const f = window.fetch; window.fetch = async (url, init) => { if (String(url).includes('/api/floor/chat') && init?.method === 'POST' && window.__refuse > 0) { window.__refuse--; window.__sent.push(JSON.parse(init.body)); return new Response(JSON.stringify({ error: 'the host is offline' }), { status: 409, headers: { 'content-type': 'application/json' } }); } return f(url, init); }; return 1; })()`);
await typeAndSend('after a refusal');
await waitSent(6);
await pressSend();
await waitSent(7);
await pressSend();
await waitSent(8);
s = await sent();
ok(s[5]?.key && s[6]?.key === s[5].key && s[7]?.key === s[5].key, 'a refused send keeps its key for the next press of the same box', s.slice(5).map((x) => x.key));
const after = await chats();
ok(after.length === 1 && after[0] === 'after a refusal', 'and the press that is taken delivers it once', after);

// 5. A send taken with its answer lost, then the box emptied by hand and the
//    same words typed again (QA's 0.19.11 round, fix 3): a new message, so a
//    new key, and the desk has both. It carried the old key, the board
//    answered a repeat, and the page said sent with nothing delivered.
await page.evalJs('window.__lose = 1');
await typeAndSend('cleared, then again');
await waitSent(9);
await page.evalJs(`(() => { const ta = document.querySelector('#p-text'); ta.value = ''; ta.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
await typeAndSend('cleared, then again');
await waitSent(10);
s = await sent();
const twice = await chats();
ok(s[9]?.key && s[9].key !== s[8]?.key && twice.filter((t) => t === 'cleared, then again').length === 2, 'the same words typed again into a box emptied by hand, after a lost answer, carry a new key and reach the desk again', [s.slice(8).map((x) => x.key), twice]);

await page.shot(`${out}/send-key-panel.png`, '#floor-panel');
const errs = (await page.console()).filter((e) => !/Failed to fetch/.test(e.text ?? ''));
ok(errs.length === 0, 'no console errors but the staged lost answers', errs.slice(0, 3));
await page.close();
console.log(bad ? `FAIL · ${bad} of ${rows} red` : `PASS · ${rows} of ${rows}`);
process.exit(bad ? 1 : 0);
