#!/usr/bin/env node
/**
 * A send's key from a meeting room (0.19.11; board.mobile, "A send's key").
 * seed-meeting.mjs's floor and host, a room of Bo and Cy opened by its
 * address. The room sends one /api/floor/chat a recipient; when every
 * answer is lost the words stay in the box, and a second press sent them to
 * everyone again. With the box's key, each desk has the message once.
 *
 *   PORT=8926 CDP=9266 run-check-send-key-meeting.sh <dir>
 *
 * The lost answers are staged in the page (`fetch` wrapped: the request goes
 * to the board for real and its answer is thrown away); what each desk was
 * handed is the seed host's work lines.
 */
import { open } from './drive.mjs';
import { readFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:8905';
const WORK = process.argv[3];
let fails = 0;
let rows = 0;
const ok = (cond, label, seen) => { rows++; console.log(`  ${cond ? '✓' : '✗'} ${label}${!cond && seen !== undefined ? `  (saw ${JSON.stringify(seen)})` : ''}`); if (!cond) fails++; };
const stopped = (e) => { fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`FAIL · ${fails} of ${rows + 1} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const work = () => readFileSync(WORK, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

const m = await open({ base: `${base}/?meeting=new&channel=lab&agents=bo,cy` });
await m.resize(760, 980);
await m.waitFor(`document.querySelectorAll('.m-part').length === 2`, { timeout: 15000 });
await m.waitFor(`!!document.querySelector('#p-text') && !document.querySelector('#floor-panel [data-act="send"]')?.disabled`, { timeout: 10000 });
await m.evalJs(`(() => {
  window.__sent = []; window.__lose = 0;
  const real = window.fetch;
  window.fetch = async (url, init) => {
    if (String(url).includes('/api/floor/chat') && init?.method === 'POST') {
      window.__sent.push(JSON.parse(init.body));
      if (window.__lose > 0) { window.__lose--; await real(url, init); throw new TypeError('Failed to fetch'); }
    }
    return real(url, init);
  };
  return 1;
})()`);
const sent = () => m.evalJs('JSON.stringify(window.__sent)').then(JSON.parse);
const waitSent = (n) => m.waitFor(`window.__sent.length >= ${n} && !document.querySelector('#floor-panel [data-act="send"]')?.disabled`, { timeout: 12000 });
const box = () => m.evalJs(`document.querySelector('#p-text')?.value ?? null`);
const handed = (from, text) => work().slice(from).filter((x) => x.kind === 'chat' && String(x.payload?.text ?? '').includes(text)).map((x) => x.agent).sort();

const w0 = work().length;
await m.evalJs('window.__lose = 2');
await m.evalJs(`(() => { const t = document.querySelector('#p-text'); t.focus(); t.value = 'room once'; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
await m.press('#floor-panel [data-act="send"]');
await waitSent(2);
// Past a poll or two: meetingFollow gave a refused message back into the
// box it had never left, and the box read it twice.
await new Promise((r) => setTimeout(r, 3000));
ok((await box()) === 'room once', 'a room send whose every answer was lost leaves the words in the box, once', await box());
await m.press('#floor-panel [data-act="send"]');
await waitSent(4);
await m.waitFor(`document.querySelector('#p-text')?.value === ''`, { timeout: 8000 }).catch(() => {});
let s = await sent();
ok(s.length === 4 && s.every((x) => typeof x.key === 'string' && x.key && x.key === s[0].key), 'every recipient, at both presses, is sent the one key', s.map((x) => [x.agent, x.key]));
await new Promise((r) => setTimeout(r, 2500));
ok(JSON.stringify(handed(w0, 'room once')) === JSON.stringify(['bo', 'cy']), 'each desk is handed the message once', handed(w0, 'room once'));
ok((await box()) === '', 'and the box is emptied once the board has taken it', await box());

// The same words again after a taken send: a new message, a new key.
const w1 = work().length;
await m.evalJs(`(() => { const t = document.querySelector('#p-text'); t.value = 'room once'; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
await m.press('#floor-panel [data-act="send"]');
await waitSent(6);
s = await sent();
ok(s[4]?.key && s[4].key !== s[0].key && s[5]?.key === s[4].key, 'the same words after a taken send carry a new key, one for both recipients', s.slice(4).map((x) => x.key));
await new Promise((r) => setTimeout(r, 2500));
ok(JSON.stringify(handed(w1, 'room once')) === JSON.stringify(['bo', 'cy']), 'and reach both desks again', handed(w1, 'room once'));

// Lost again, then the room's box emptied by hand and the same words typed
// (0.19.12, the room's half of check-send-key's fifth step): a new message.
const w2 = work().length;
const type = (text) => m.evalJs(`(() => { const t = document.querySelector('#p-text'); t.focus(); t.value = ${JSON.stringify(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
await m.evalJs('window.__lose = 2');
await type('cleared, then again');
await m.press('#floor-panel [data-act="send"]');
await waitSent(8);
await type('');
await type('cleared, then again');
await m.press('#floor-panel [data-act="send"]');
await waitSent(10);
s = await sent();
ok(s[6]?.key && s[8]?.key && s[8].key !== s[6].key && s[9]?.key === s[8].key, 'the same words typed again into a room box emptied by hand, after a lost answer, carry a new key', s.slice(6).map((x) => x.key));
await new Promise((r) => setTimeout(r, 2500));
ok(JSON.stringify(handed(w2, 'cleared, then again')) === JSON.stringify(['bo', 'bo', 'cy', 'cy']), 'and reach both desks again', handed(w2, 'cleared, then again'));

await m.close();
console.log(fails ? `FAIL · ${fails} of ${rows} red` : `PASS · ${rows} of ${rows}`);
process.exit(fails ? 1 : 0);
