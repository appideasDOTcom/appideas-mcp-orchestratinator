#!/usr/bin/env node
/**
 * A floor to hold a meeting room on (issue #44), with a host that does what
 * a room asks of it, on a throwaway server.
 *
 *   seed-meeting.mjs <base-url> --db <scratch.db> [--key k] [--more] [--long] > work.jsonl
 *
 * Desks, all on host h1 ("testbox"):
 *   lab/bo, lab/cy, lab/dee   live, idle, a conversation each (sess-<agent>)
 *   lab/ed                    held by an editor (outside_pid): the room's
 *                             messages to it are refused, in the board's words
 *   lab2/zed                  another floor, so Add offers nothing from it
 *   lab/fay … lab/jo          with `--more` only: five more live desks, so
 *                             one floor holds two meetings and desks besides
 *   lab/orchestratinator-desktop-dev
 *                             with `--long` only: the live board's longest
 *                             id and name, one unread message
 *
 * And mail on the board: two unread messages for bo, one for cy.
 *
 * The host long-polls its work and answers it the way host/index.js does,
 * as events, printing every item it was handed as one JSON line on stdout
 * — which is how a check reads what the page actually sent, desk by desk:
 *
 *   chat       the words as the desk's user turn, then a reply from the
 *              desk ("<agent> heard: …") 600 ms later. cy says `queued`
 *              first and records 1.5 s later, the way a working window
 *              holds a message. A message starting with "/" is a command:
 *              a `done` delivery with the window's sentence, no user turn.
 *   permission nothing back but the line: the check reads which desk it
 *              was for
 *   sessions   the desk's conversations: its own, and sess-<agent>-old.
 *              Any session named in the file `--gone` lists is left out,
 *              so Resume sees it gone
 *   reopen     the desk's session becomes the one asked for
 *
 * A control file (`--ctl`, JSON, re-read on each poll) lets a check change
 * the board between steps without SQL of its own: { "session": { "bo":
 * "sess-bo-new" } } puts bo on another conversation (a /clear), the way the
 * host would report it. `gone: [ids]` leaves those conversations out of
 * the sessions list (Resume sees them gone), `slow: { bo: 4000 }` holds a
 * desk's recording that long (the room's "in line" note), and
 * `reopenFail: ["bo"]` answers a reopen with the host's error, as a busy
 * window does. `asking: ["bo"]` holds bo's messages as a host holds one
 * behind its Claude Code's own question (`queued`, held: 'asking') until
 * the list no longer names it. `board: { "bo": { "mail": 1, "open": 2,
 * "claimed": 1 } }` puts that many unread messages, unclaimed tasks and
 * claimed tasks on the board for bo, so its box in a room carries all three
 * badges as the page draws them; when the file no longer says so, those
 * tasks are done (the mail is the page's to mark read).
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
// The Node floor in words, before better-sqlite3 is opened: a Node-API 9 node
// segfaults on it with none (src/node-floor.js). A copy holding an older src/
// has no such file, and that is not this script's fault to report.
await import('../../../src/node-floor.js').catch((e) => { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; });

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(`${REPO}/package.json`);
const Database = require('better-sqlite3');
// As a file: URL. A plain path with a drive letter is refused on Windows
// (ERR_UNSUPPORTED_ESM_URL_SCHEME), and the catch hid that: the PC's page
// checks ran without the host's real attachment wording (core-windows, 0.20.8).
const UP = await import(pathToFileURL(`${REPO}/host/uploads.js`).href).catch(() => ({ withAttachments: (t) => t }));

const args = process.argv.slice(2);
const base = (args[0] ?? '').startsWith('http') ? args[0] : 'http://localhost:8905';
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const KEY = flag('key', 'k');
const DB = flag('db', `${REPO}/data/scratch.db`);
const CTL = flag('ctl', null);
const HOST = 'h1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const db = new Database(DB);
const DESKS = [
  { channel: 'lab', agent: 'bo' },
  { channel: 'lab', agent: 'cy' },
  { channel: 'lab', agent: 'dee' },
  { channel: 'lab', agent: 'ed', editor: 4242 },
  { channel: 'lab2', agent: 'zed' },
  // `--more`: five more live desks on lab, for a floor with room for two
  // meetings and desks left over (check-meeting-box.mjs). After the others,
  // so the desks check-meeting.mjs reads keep their seats.
  ...(args.includes('--more') ? ['fay', 'gus', 'hal', 'ivy', 'jo'].map((agent) => ({ channel: 'lab', agent })) : []),
  // `--long`: a desk whose id and name are the live board's longest
  // (check-plate-fit.mjs: a nameplate line cut to fit, and a room's Nudge
  // naming it on one line). Last, so every other desk keeps its seat.
  ...(args.includes('--long') ? [{ channel: 'lab', agent: 'orchestratinator-desktop-dev' }] : []),
];
db.prepare(`INSERT OR REPLACE INTO hosts (host_id, name, last_seen) VALUES (?, ?, datetime('now'))`).run(HOST, 'testbox');
// A host as current as the tree: it fetches attachments (issue #31). Skipped
// on a schema from before the column.
try { db.prepare(`UPDATE hosts SET uploads = 1 WHERE host_id = ?`).run(HOST); } catch { /* no column */ }
DESKS.forEach((d, i) => {
  db.prepare(`INSERT OR REPLACE INTO agents (channel, agent, last_seen) VALUES (?, ?, datetime('now'))`).run(d.channel, d.agent);
  db.prepare(`INSERT OR REPLACE INTO personas (channel, agent, seat, assigned_at) VALUES (?, ?, ?, datetime('now'))`).run(d.channel, d.agent, i);
  db.prepare(
    `INSERT OR REPLACE INTO hosted_desks (channel, agent, host_id, cwd, window_id, outside_pid, sdk_session_id, state, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'idle', datetime('now'))`,
  ).run(d.channel, d.agent, HOST, `/repo/${d.agent}`, d.editor ? null : `${d.agent}-window`, d.editor ?? null, `sess-${d.agent}`);
});
setInterval(() => db.prepare(`UPDATE hosts SET last_seen = datetime('now') WHERE host_id = ?`).run(HOST), 2000);

// Hair on two of them, so a check of the room's hair borders sees two
// colours set and the default (dark brown, DEFAULT_HAIR) on the rest.
db.prepare(`INSERT OR REPLACE INTO agent_profile (agent, hair) VALUES ('bo', '#d9a441'), ('cy', '#b1583a')`).run();

// The agents talking among themselves on the board: two messages waiting for
// bo, one for cy — what a nudge is for. Stored as tools.js stores a body.
const put = db.prepare(`INSERT INTO messages (channel, from_agent, to_agent, body) VALUES ('lab', ?, ?, ?)`);
put.run('cy', 'bo', JSON.stringify('bo, the build went red after your merge'));
put.run('dee', 'bo', JSON.stringify('bo, lint is failing too'));
put.run('bo', 'cy', JSON.stringify('cy, the contract for /api/x changed'));
if (args.includes('--long')) put.run('bo', 'orchestratinator-desktop-dev', JSON.stringify('the pin moved'));

const sessionOf = (channel, agent) => db.prepare(`SELECT sdk_session_id FROM hosted_desks WHERE channel = ? AND agent = ?`).get(channel, agent)?.sdk_session_id;
let uuid = 0;
const events = (evs) => fetch(`${base}/api/host/events`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY },
  body: JSON.stringify({ host_id: HOST, events: evs }),
}).then((r) => r.json()).catch((e) => ({ error: String(e) }));
const turn = (channel, agent, role, text) => ({
  type: 'turn', channel, agent, session_id: sessionOf(channel, agent), role, text, at: new Date().toISOString(), uuid: `m${++uuid}`,
});

// A conversation each before any room: a room starts from now, so none of
// this is in its transcript — the check asserts exactly that.
for (const d of DESKS) {
  await events([
    turn(d.channel, d.agent, 'user', `an old question for ${d.agent}`),
    turn(d.channel, d.agent, 'assistant', `${d.agent}'s old answer, from before any meeting room`),
  ]);
}

const ctl = () => {
  if (!CTL || !existsSync(CTL)) return {};
  try { return JSON.parse(readFileSync(CTL, 'utf8')); } catch { return {}; }
};
let applied = '';
let boarded = '{}';
const ctlTasks = [];
function applyBoard(c) {
  const key = JSON.stringify(c.board ?? {});
  if (key === boarded) return;
  boarded = key;
  for (const id of ctlTasks.splice(0)) db.prepare(`UPDATE tasks SET status = 'done', updated_at = datetime('now') WHERE id = ?`).run(id);
  const open = db.prepare(`INSERT INTO tasks (channel, title, body, assignee, created_by) VALUES ('lab', ?, '', ?, 'seed')`);
  for (const [agent, n] of Object.entries(c.board ?? {})) {
    for (let i = 0; i < (n.mail ?? 0); i++) put.run('seed', agent, JSON.stringify(`ctl mail ${i} for ${agent}`));
    for (let i = 0; i < (n.open ?? 0); i++) ctlTasks.push(open.run(`ctl open ${i}`, agent).lastInsertRowid);
    for (let i = 0; i < (n.claimed ?? 0); i++) {
      const id = open.run(`ctl claimed ${i}`, agent).lastInsertRowid;
      db.prepare(`UPDATE tasks SET status = 'claimed', claimed_by = ?, updated_at = datetime('now') WHERE id = ?`).run(agent, id);
      ctlTasks.push(id);
    }
  }
}
function applyCtl() {
  const c = ctl();
  applyBoard(c);
  const key = JSON.stringify(c.session ?? {});
  if (key === applied) return;
  applied = key;
  for (const [agent, sid] of Object.entries(c.session ?? {})) {
    events([{ type: 'session', channel: 'lab', agent, session_id: sid }]);
  }
}

console.error(`seeded ${DESKS.map((d) => `${d.channel}/${d.agent}`).join(', ')} on ${base}; host ${HOST} taking work`);

async function handle(item) {
  const { channel, agent, kind, payload } = item;
  if (kind === 'chat') {
    // A message's files are typed under its words as the host types them
    // (host/uploads.js withAttachments), under a made-up home: nothing is
    // fetched, so this host proves what the page sent and draws, not the fetch.
    const files = Array.isArray(payload?.files) ? payload.files : [];
    const text = files.length
      ? UP.withAttachments(payload?.text ?? '', files.map((f) => `/Users/seed/.orchestratinator/uploads/${f.id}/${f.name}`))
      : payload?.text ?? '';
    // /clear, as a desk's Claude Code on the process path runs it (desktop-dev's
    // walk of 0.16.2 on 2.1.331): no receipt and no user turn, a new
    // conversation named by its init, and Claude Code's own record of the
    // command filed on that new conversation as a `command-name` context turn.
    if (text.trim() === '/clear') {
      await sleep(300);
      const sid = `sess-${agent}-clr${++uuid}`;
      await events([{ type: 'session', channel, agent, session_id: sid }]);
      await sleep(200);
      await events([{ ...turn(channel, agent, 'context', '<command-name>/clear</command-name>\n            <command-message>clear</command-message>\n            <command-args></command-args>'), session_id: sid, tool_name: 'command-name' }]);
      return;
    }
    if (text.startsWith('/')) {
      await sleep(300);
      // A command is confirmed on its own receipt (host/window.js
      // commandReceipt), which the board turns into a `done` note.
      await events([{ type: 'receipt', channel, agent, command: text.slice(1).split(/\s/)[0], text, said: `${text} — done in ${agent}'s window` }]);
      return;
    }
    // A room's notice (roomNoticeText) is one <meeting-room> block, which the
    // real relay files as a `context` turn labelled meeting-room
    // (contextTagOf), never as the operator's words. Echoed as a user turn
    // with a reply, it put five reds in this check from the day notices
    // went in (seen 2026-11-27, the same five at HEAD as a control).
    // A lead's notice (0.17.14) is filed the same way, under its own tag.
    // `silent: ["meeting-lead"]` in the control file files nothing for it, so
    // a row can see the floor redraw for the lead alone (check-meeting-lead).
    const tagged = /^<(meeting-room|meeting-lead)>[\s\S]*<\/\1>$/.exec(text.trim());
    if (tagged) {
      if ((ctl().silent ?? []).includes(tagged[1])) return;
      await sleep(150);
      await events([{ ...turn(channel, agent, 'context', text), tool_name: tagged[1] }]);
      return;
    }
    // `asking: ["bo"]` in the control file: the desk's own Claude Code is
    // asking (a host's ask), so the host holds the message and says so
    // (host/agent.js armHeld, F17): `queued` with held: 'asking', and the
    // message reaches the conversation only once the control lets it go
    // (the answer). check-room-asking.mjs (issue #74) drives it.
    if ((ctl().asking ?? []).includes(agent)) {
      await sleep(150);
      await events([{ type: 'delivery', channel, agent, state: 'queued', held: 'asking', text }]);
      while ((ctl().asking ?? []).includes(agent)) await sleep(200);
    }
    if (agent === 'cy') {
      await sleep(200);
      await events([{ type: 'delivery', channel, agent, state: 'queued', text }]);
      await sleep(1500);
    } else {
      await sleep(Number(ctl().slow?.[agent]) || 250);
    }
    await events([turn(channel, agent, 'user', text)]);
    await sleep(600);
    await events([turn(channel, agent, 'assistant', `${agent} heard: ${text}`)]);
  } else if (kind === 'sessions') {
    const gone = new Set(ctl().gone ?? []);
    const rows = [sessionOf(channel, agent), `sess-${agent}`, `sess-${agent}-old`]
      .filter((id, i, all) => id && all.indexOf(id) === i && !gone.has(id))
      .map((id) => ({ id, title: `conversation ${id}`, spoken: true }));
    await sleep(200);
    await events([{ type: 'sessions', channel, agent, at: new Date().toISOString(), rows }]);
  } else if (kind === 'reopen') {
    await sleep(400);
    if ((ctl().reopenFail ?? []).includes(agent)) {
      await events([{ type: 'error', channel, agent, code: 'reopen_failed', message: 'not reopened — the window is still working: ✻ Working… (esc to interrupt)' }]);
      return;
    }
    await events([{ type: 'session', channel, agent, session_id: payload?.session_id ?? `sess-${agent}-fresh` }]);
  }
}

for (;;) {
  applyCtl();
  try {
    const r = await fetch(`${base}/api/host/work?host_id=${HOST}&wait=2`, { headers: { 'x-orchestratinator-key': KEY } });
    const got = await r.json();
    for (const item of got.work ?? []) {
      console.log(JSON.stringify({ at: Date.now(), kind: item.kind, channel: item.channel, agent: item.agent, payload: item.payload }));
      handle(item).catch((e) => console.error(`handling ${item.kind}: ${e}`));
    }
  } catch (e) {
    console.error(`work poll: ${e}`);
    await sleep(500);
  }
}
