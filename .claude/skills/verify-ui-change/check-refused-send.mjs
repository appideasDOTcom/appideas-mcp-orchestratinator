#!/usr/bin/env node
/**
 * A room's message that no desk got (OR-240), on a seeded desk
 * (seed-desk.mjs) whose host is then taken offline.
 *
 *   PORT=8967 CDP=9347 .claude/skills/verify-ui-change/run-check-refused-send.sh "$PWD"
 *
 * desktop-dev's picture, the designer's reading: a message every desk
 * refused was drawn at the top of the room, above everything said before
 * it, so in a long room the person pressed Send and saw nothing. An entry
 * blocked before it is sent has no place of its own (meetingItems), and the
 * whole message went to 0.25. The rule: it stands after everything that was
 * in the room when it was sent, and stays there as later things arrive
 * under it. The runner hands this check the seed's pid and the database:
 * the host is offline once its heartbeat has stopped and its last word is
 * old. About 25 s.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { open } from './drive.mjs';

const [base = 'http://localhost:8967', DB, PIDFILE, SHOT] = process.argv.slice(2);
const CH = 'lab', AG = 'bo', KEY = 'k', HOSTID = 'h1', SID = `sess-${AG}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const ok = (cond, label, seen) => { console.log(`  ${cond ? '✓' : '✗'} ${label}${!cond && seen !== undefined ? `  (saw ${JSON.stringify(seen)})` : ''}`); if (!cond) bad++; };
const stopped = (e) => { bad++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`FAIL · ${bad} of the refused-send checks`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);

const hostEvents = (events) => fetch(`${base}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: HOSTID, events }) }).then((r) => r.json());
const work = () => fetch(`${base}/api/host/work?host_id=${HOSTID}&wait=0`, { headers: { 'x-orchestratinator-key': KEY } }).then((r) => r.json()).then((b) => b.work ?? []);
const sql = (q) => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' });
let n = 0;
const turn = (role, text) => ({ type: 'turn', channel: CH, agent: AG, session_id: SID, at: new Date().toISOString(), uuid: `refused-${++n}`, role, text });
const say = (page, text) => page.evalJs(`(() => { const ta = document.querySelector('#p-text'); ta.value = ${JSON.stringify(text)}; ta.dispatchEvent(new Event('input', { bubbles: true })); ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
// The room's items in the order drawn, each cut to its first words.
const drawn = (page) => page.evalJs(`[...document.querySelector('#p-turns').children].map((x) => (x.innerText ?? '').replace(/\\s+/g, ' ').trim().slice(0, 90)).filter(Boolean)`);
const at = (list, words) => list.findIndex((x) => x.includes(words));

await work();
const m = await open({ base: `${base}/?meeting=new&channel=${CH}&agents=${AG}` });
await m.resize(900, 900);
await m.waitFor(`!!document.querySelector('#p-text')`);
await sleep(2200);

console.log('\na room with things said in it');
await say(m, 'Firstword, to the room.');
let w = [];
// The room's notice to the desk is chat work too (this host does not say `before`); it is not filed here.
for (const end = Date.now() + 6000; Date.now() < end && !w.length;) { w = (await work()).filter((x) => x.kind === 'chat' && /Firstword/.test(x.payload?.text ?? '')); if (!w.length) await sleep(200); }
await hostEvents([turn('user', w[0]?.payload.text ?? 'Firstword, to the room.'), turn('assistant', 'Heardword one.'), turn('assistant', 'Heardword two.'), turn('assistant', 'Heardword three.')]);
await m.waitFor(`/Heardword three/.test(document.querySelector('#p-turns')?.innerText ?? '')`, { timeout: 8000 }).catch(() => {});
let d = await drawn(m);
ok(at(d, 'Firstword') >= 0 && at(d, 'Firstword') < at(d, 'Heardword three'), 'the fixture: a delivered message and three answers, in order', d);

console.log('\na message its only desk refuses: the host is offline');
process.kill(Number(readFileSync(PIDFILE, 'utf8').trim()));
await sleep(300);
sql(`UPDATE hosts SET last_seen = '2020-01-01 00:00:00' WHERE host_id = '${HOSTID}'`);
await m.waitFor(`(() => { const b = document.querySelector('#p-text'); return !!b; })()`);
await sleep(5200);
await say(m, 'Lostword, which nobody got.');
await m.waitFor(`/Lostword/.test(document.querySelector('#p-turns')?.innerText ?? '')`, { timeout: 8000 }).catch(() => {});
await sleep(600);
d = await drawn(m);
console.log('== the room, top to bottom:', JSON.stringify(d));
ok(at(d, 'Lostword') >= 0, 'the fixture: the message is drawn, refused', d);
ok(at(d, 'Lostword') === d.length - 1 && at(d, 'Lostword') > at(d, 'Heardword three'), 'a message nobody got is the last thing in the room, under everything said before it', { lost: at(d, 'Lostword'), of: d.length });
if (SHOT) await m.shot(SHOT);

console.log('\nsomething said after it');
sql(`UPDATE hosts SET last_seen = datetime('now') WHERE host_id = '${HOSTID}'`);
await hostEvents([turn('assistant', 'Laterword, said afterwards.')]);
await m.waitFor(`/Laterword/.test(document.querySelector('#p-turns')?.innerText ?? '')`, { timeout: 8000 }).catch(() => {});
d = await drawn(m);
ok(at(d, 'Laterword') > at(d, 'Lostword') && at(d, 'Lostword') > at(d, 'Heardword three'), 'what arrives later is under it, and it stays where it was sent', d);

console.log('\nthe small words of a room and of a dialog, in both themes (OR-243)');
// A desk's word under a message, in the state it has, read on a copy put
// beside the real one so all of them are there at once; and a dialog's
// refusal, on its own ground. 4.5:1 is small text's.
for (const theme of ['light', 'dark']) {
  await m.scheme(theme);
  await sleep(200);
  const c = await m.evalJs(`(() => {
    const rgba = (c) => { const n = (c.replace(/^color\\(srgb/, '').match(/[\\d.]+/g) ?? []).map(Number); return [...(/^color\\(/.test(c) ? n.slice(0, 3).map((v) => Math.round(v * 255)) : n.slice(0, 3)), n[3] ?? 1]; };
    const ground = (el) => { for (let e = el; e; e = e.parentElement) { const b = rgba(getComputedStyle(e).backgroundColor); if (b[3] === 1) return b.slice(0, 3); if (b[3] > 0) return null; } return null; };
    const lum = (c) => c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, k) => t + v * [0.2126, 0.7152, 0.0722][k], 0);
    const real = document.querySelector('.m-delivs .m-deliv');
    if (!real) return null;
    const read = (cls, home) => {
      const el = document.createElement('span');
      el.className = cls; el.textContent = 'word';
      home.append(el);
      const on = ground(el), ink = rgba(getComputedStyle(el).color).slice(0, 3);
      el.remove();
      const [hi, lo] = on ? [lum(ink), lum(on)].sort((a, b) => b - a) : [];
      return on ? Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100 : null;
    };
    return { delivered: read('m-deliv ok', real.parentElement), waiting: read('m-deliv wait', real.parentElement), refusal: read('dlg-err', document.body) };
  })()`);
  ok(!!c && Object.values(c).every((r) => r >= 4.5), `in ${theme} "delivered", "waiting" and a dialog's refusal are each at least 4.5:1 on their ground`, c);
}
await m.scheme(null);

await m.close?.();
console.log(bad ? `FAIL · ${bad} of the refused-send checks` : 'PASS · every refused-send check');
process.exit(bad ? 1 : 0);
