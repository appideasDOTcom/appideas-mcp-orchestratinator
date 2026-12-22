#!/usr/bin/env node
/**
 * A message from someone else, drawn once on the page (0.19.11). The board
 * leaves the "From <name>:" line in a user turn's text on /api/floor/turns,
 * for a shipped phone that reads the sender off the text alone (mobile-dev
 * 16072), with `from` beside it. The page names the sender from `from`, so
 * it must not draw the line again in the bubble (spokenText in
 * src/ui/floor.js).
 *
 *   node --experimental-websocket .claude/skills/verify-ui-change/check-from-line.mjs http://localhost:8905 [out-dir] [channel] [agent] [key] [seed-host-id]
 *
 * The turns go in as a host files them (/api/host/events), on seed-desk.mjs's
 * desk and session: another agent's send_file, another operator's message,
 * and the desk's own operator's.
 */
import { open } from './drive.mjs';
import { tmpdir } from 'node:os';

const base = process.argv[2] ?? 'http://localhost:8905';
const out = process.argv[3] ?? tmpdir();
const CH = process.argv[4] ?? 'lab';
const AG = process.argv[5] ?? 'bo';
const KEY = process.argv[6] ?? 'k';
const HOSTID = process.argv[7] ?? 'h1';
const SESSION = `sess-${AG}`;

let bad = 0;
let rows = 0;
const ok = (cond, label, seen) => { rows++; console.log(`  ${cond ? '✓' : '✗'} ${label}${!cond && seen !== undefined ? `  (saw ${JSON.stringify(seen)})` : ''}`); if (!cond) bad++; };
const stopped = (e) => { bad++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`FAIL · ${bad} of ${rows + 1} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);

const FILE = 'From qa:\n\nA file: notes.txt (1 KB).\n\nAttached by qa:\n- /Users/dev/.orchestratinator/uploads/f_1/notes.txt';
const GUEST = 'From Gail:\n\nlook at this one';
const MINE = 'and mine, as typed';
const put = await fetch(`${base}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: HOSTID, events: [FILE, GUEST, MINE].map((text, i) => ({ type: 'turn', channel: CH, agent: AG, session_id: SESSION, role: 'user', text, at: `2026-12-21T12:0${i}:00Z`, uuid: `fl-${i}` })) }) }).then((r) => r.json());
const api = (await (await fetch(`${base}/api/floor/turns?channel=${CH}&agent=${AG}&session=${encodeURIComponent(SESSION)}`)).json()).rows.filter((r) => r.role === 'user').slice(-3);
ok(put.applied === 3 && api.map((r) => [r.text, r.from ?? null]).join('|') === [[FILE, 'qa'], [GUEST, 'Gail'], [MINE, null]].join('|'),
  'the fixture: the board answers each turn with its "From" line in its text and its sender beside it', api.map((r) => [r.text, r.from]));

const page = await open({ base, view: 'floor' });
await page.resize(1400, 950);
await page.evalJs(`window.floorOpenDesk(${JSON.stringify(CH)}, ${JSON.stringify(AG)})`);
await page.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === ${JSON.stringify(AG)}`);
await page.waitFor(`[...document.querySelectorAll('#floor-panel .t.t-user')].some((n) => n.textContent.includes('and mine, as typed'))`, { timeout: 10000 });
const drawn = await page.evalJs(`JSON.stringify([...document.querySelectorAll('#floor-panel .t.t-user')].slice(-3).map((n) => ({
  who: n.querySelector('.t-who')?.childNodes[0]?.textContent ?? null,
  body: n.querySelector('.t-body')?.textContent ?? null,
  files: [...n.querySelectorAll('.t-file')].map((f) => f.textContent),
  all: n.textContent,
})))`).then(JSON.parse);
const [f, g, m] = drawn;
ok(f?.who === 'qa' && f?.body === 'A file: notes.txt (1 KB).' && f?.files?.length === 1 && f.files[0].endsWith('notes.txt'),
  'another agent\'s send_file is drawn as from qa, its words and its file', f);
ok(g?.who === 'Gail' && g?.body === 'look at this one', 'another operator\'s message is drawn as from Gail, with her words', g);
ok(m?.who === 'you' && m?.body === MINE, 'the desk\'s own operator\'s is drawn as yours, as typed', m);
ok(drawn.every((x) => !/From (qa|Gail):/.test(x.all)), 'no bubble draws the "From" line the text carries', drawn.map((x) => x.all));

await page.shot(`${out}/from-line-panel.png`, '#floor-panel');
const errs = await page.console();
ok(errs.length === 0, 'no console errors', errs.slice(0, 3));
await page.close();
console.log(bad ? `FAIL · ${bad} of ${rows} red` : `PASS · ${rows} of ${rows}`);
process.exit(bad ? 1 : 0);
