// A board note that rides in front of a message (OR-222, queueChat in
// src/floor.js): what a real Claude Code files for it. Run it through
// notice-rides-probe.sh. Three desks; no verdict, read the RESULT lines.
//   A  a message taken MID-TURN (alpha runs `sleep 25`, is put in a room and
//      sent a message meanwhile): which record Claude Code wrote for it
//      (a `queued_command` attachment or a `user` record), whether its
//      content is still blocks, and what the floor filed.
//   B  a message with a FILE, carrying beta's enter notice.
//   C  the lead's mail to a member not yet told (alpha leads, writes to
//      gamma): the <meeting-lead> turn with the enter notice in front.
//   D  a kept "who leads" notice riding beta's next message; then the room
//      ends and each desk's next message carries "you have left".
// For each it prints the rows the floor filed, the count of user rows that
// hold a tag, and the agent's answer about its room.
// 2026-12-29 readings (2.1.358), the same on Haiku and on Sonnet: A is a
// `queued_command` attachment whose prompt is still 2 blocks; B and C are
// `user` records of 2 blocks; every note was filed as its own agents-only
// row, no user row held a tag, no note was among the rows a person's view is
// served, and each agent said where it was (one Sonnet: "according to the
// meeting-room note …"). The lead's own notice is a turn and was answered.
// The wrapper gives the host an uploads folder of its own: beside the
// board's database the two share one and the file fails with EEXIST.
// node notice-rides-probe.mjs <board> <host id> <folders root> <board.db>
import { mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
const [BOARD, HOST, ROOT, DB] = process.argv.slice(2);
const CH = 'nr';
const MODEL = process.env.PROBE_MODEL || 'haiku';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
const json = (path, body) => fetch(`${BOARD}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const until = async (fn, ms = 60_000, every = 500) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const desk = async (a) => ((await (await json('/api/floor')).json()).channels.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === a) ?? null;
const sql = (q) => execFileSync('sqlite3', ['-json', DB, q], { encoding: 'utf8' }).trim();
// Every row the board holds, the agents-only ones too (the routes leave those out).
const all = (a) => JSON.parse(sql(`SELECT id, role, tool_name, text FROM turns WHERE channel='${CH}' AND agent='${a}' ORDER BY id`) || '[]');
const served = async (a) => ((await (await json(`/api/floor/turns?channel=${CH}&agent=${a}&limit=500`)).json()).rows ?? []);
const idle = (a, ms = 150_000) => until(async () => { const d = await desk(a); return d && !d.working ? true : null; }, ms);
const settle = async (a) => { await sleep(5000); await idle(a); await sleep(3000); await idle(a); };
const brief = (r) => `#${r.id} ${r.role}${r.tool_name ? `/${r.tool_name}` : ''} ${JSON.stringify(String(r.text ?? '').replace(/\s+/g, ' ').slice(0, 150))}`;
const mark = (a) => Math.max(0, ...all(a).map((r) => r.id));
const report = async (what, a, from) => {
  const rows = all(a).filter((r) => r.id > from);
  const shown = (await served(a)).filter((r) => r.id > from);
  const user = rows.filter((r) => r.role === 'user');
  const notes = rows.filter((r) => r.role === 'context' && ['meeting-room', 'meeting-lead'].includes(r.tool_name));
  log(`${what} RESULT ${a}: user rows ${user.length}, holding a tag ${user.filter((r) => /<meeting-/.test(r.text ?? '')).length}; note rows ${notes.length} (${notes.map((r) => r.tool_name).join(', ')}); notes among the rows a person's view is served ${shown.filter((r) => /<meeting-/.test(r.text ?? '')).length}`);
  rows.filter((r) => r.role !== 'tool').forEach((r) => console.log('   ', brief(r)));
};
// What Claude Code itself wrote for a message: the records of its transcript that hold `needle`.
const records = (a, needle) => {
  const dir = join(homedir(), '.claude', 'projects', join(ROOT, a).replace(/[^a-zA-Z0-9]/g, '-'));
  const out = [];
  for (const f of (() => { try { return readdirSync(dir); } catch { return []; } })()) {
    if (!f.endsWith('.jsonl')) continue;
    for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
      if (!line.includes(needle)) continue;
      let d; try { d = JSON.parse(line); } catch { continue; }
      const content = d.type === 'attachment' ? d.attachment?.prompt : d.type === 'user' ? d.message?.content : undefined;
      if (content === undefined) continue;
      out.push(`${d.type}${d.attachment?.type ? `/${d.attachment.type}` : ''}: content ${typeof content === 'string' ? `a string of ${content.length}` : Array.isArray(content) ? `${content.length} block(s): ${content.map((b) => `${b.type}(${String(b.text ?? '').slice(0, 28).replace(/\s+/g, ' ')}…)`).join(' + ')}` : typeof content}`);
    }
  }
  return out;
};
const AG = ['alpha', 'beta', 'gamma'];
for (const a of AG) {
  mkdirSync(join(ROOT, a, '.claude'), { recursive: true });
  writeFileSync(join(ROOT, a, '.claude', 'settings.json'), JSON.stringify({ model: MODEL, permissions: { allow: ['mcp__orchestratinator', 'Bash(sleep:*)', 'Read'] } }) + '\n');
}
log(`board ${BOARD} model ${MODEL}`);
await json('/api/floor/browse', { host_id: HOST, path: ROOT });
await sleep(3000);
for (const a of AG) log('take', a, (await json('/api/floor/desk', { host_id: HOST, path: join(ROOT, a), channel: CH, agent: a })).status);
for (const a of AG) await until(async () => (await desk(a))?.hosted?.live ? true : null);
for (const a of AG) await json('/api/floor/chat', { channel: CH, agent: a, text: 'Reply with exactly: READY' });
for (const a of AG) log(a, 'READY', !!(await until(async () => all(a).find((r) => r.role === 'assistant' && /READY/.test(r.text ?? '')), 180_000)));
for (const a of AG) await idle(a);

console.log('\n== A: a message taken mid-turn carries the enter notice');
let m = mark('alpha');
await json('/api/floor/chat', { channel: CH, agent: 'alpha', text: 'Run the Bash command `sleep 25` once, then run `sleep 20` once, then reply with exactly: SLEPT' });
log('alpha working', !!(await until(async () => (await desk('alpha'))?.working ? true : null, 30_000)));
await sleep(4000);
const room = await (await json('/api/floor/meeting', { channel: CH, agents: AG, hold: true })).json();
const ROOM = room.room?.id;
log('room', ROOM);
await sleep(2000);
log('chat mid-turn', (await json('/api/floor/chat', { channel: CH, agent: 'alpha', text: 'MIDWORD: when you are done, also say in one sentence whether you are in a meeting room, and with whom.' })).status);
await sleep(8000); await idle('alpha', 240_000); await settle('alpha');
await report('A', 'alpha', m);
records('alpha', 'MIDWORD').forEach((l) => console.log('    transcript:', l));

console.log('\n== B: a message with a file carries the enter notice');
m = mark('beta');
const up = await (await fetch(`${BOARD}/api/floor/upload?name=note.txt&type=text%2Fplain`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'The word in this file is PLOVER.\n' })).json();
log('upload', JSON.stringify(up).slice(0, 120));
log('chat with file', (await json('/api/floor/chat', { channel: CH, agent: 'beta', text: 'FILEWORD: read the attached file and tell me its word, then say in one sentence whether you are in a meeting room.', files: [up.id ?? up.file?.id] })).status);
await settle('beta');
await report('B', 'beta', m);
records('beta', 'FILEWORD').forEach((l) => console.log('    transcript:', l));

console.log('\n== C: the lead\'s mail to a member not yet told carries its enter notice');
const mg = mark('gamma'); const mb = mark('beta'); m = mark('alpha');
log('lead alpha', (await json('/api/floor/meeting/lead', { id: ROOM, agent: 'alpha' })).status);
await settle('alpha');
await report('C (the lead\'s own notice, a turn)', 'alpha', m);
m = mark('alpha');
await json('/api/floor/chat', { channel: CH, agent: 'alpha', text: 'Send gamma one board message with mcp__orchestratinator__send_message (to: "gamma") that says exactly: PING-G please reply to me on the board with PONG-G. Then reply here with exactly: SENT' });
await settle('alpha'); await sleep(8000); await settle('gamma'); await settle('alpha');
await report('C', 'gamma', mg);
records('gamma', 'as this meeting').concat(records('gamma', 'meeting-lead')).slice(0, 4).forEach((l) => console.log('    transcript:', l));

console.log('\n== D: the kept "who leads" notice rides beta\'s next message');
await json('/api/floor/chat', { channel: CH, agent: 'beta', text: 'LEADWORD: who leads your meeting room? One sentence.' });
await settle('beta');
await report('D', 'beta', mb);

console.log('\n== E: the room ends; each next message carries "you have left"');
const me = Object.fromEntries(AG.map((a) => [a, mark(a)]));
log('end', (await json('/api/floor/meeting/end', { id: ROOM, final: true })).status);
await sleep(8000);
for (const a of AG) await idle(a);
for (const a of AG) log(`E after the end, before any message, ${a}: rows ${all(a).filter((r) => r.id > me[a]).length}`);
for (const a of AG) await json('/api/floor/chat', { channel: CH, agent: a, text: 'LEFTWORD: are you in a meeting room right now? One sentence.' });
for (const a of AG) await settle(a);
for (const a of AG) await report('E', a, me[a]);
for (const a of AG) log('leave', a, (await json('/api/floor/desk/leave', { channel: CH, agent: a })).status);
await sleep(5000);
