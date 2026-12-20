#!/usr/bin/env node
/**
 * A desk nobody has spoken to steps aside for a conversation begun in its
 * folder after it (0.18.6, costmo's "Fix it in 0.18.6", 2026-12-12: New team
 * starts every desk's Claude Code at once, and a conversation he then began
 * in VS Code in Strategist's folder reached only History). Run by
 * step-aside-probe.sh, which stands up the scratch board, the dev host and
 * the folder, and tears them down; this file is the driver alone.
 *
 *   node step-aside-probe.mjs <board> <host id> <folder> <host log>
 *
 * The outside conversation is a person's Claude Code, interactive on a pty,
 * which the roster lists as a terminal's. VS Code itself is not driven: its
 * window would be on the operator's screen.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { windowEnv } from '../../../host/claude.js';

const [BOARD, HOST, FOLDER, LOG] = process.argv.slice(2);
const CH = 'probe', AGENT = FOLDER.split('/').filter(Boolean).at(-1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (p, b) => (await fetch(BOARD + p, b === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json().catch(() => ({}));
const until = async (fn, ms = 90_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(500); } };
const desk = async () => ((await j('/api/floor')).channels?.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === AGENT) ?? null;
const rows = async () => (await j(`/api/floor/turns?channel=${CH}&agent=${AGENT}&limit=500`)).rows ?? [];
const lastId = async () => Math.max(0, ...(await rows()).map((r) => r.id));
const since = async (m) => (await rows()).filter((r) => r.id > m);
const log = () => readFileSync(LOG, 'utf8');
let fails = 0;
const row = (ok, what, saw = '') => { if (!ok) fails++; console.log(`  ${ok ? '✓' : '✗'} ${what}${saw ? `  — ${String(saw).slice(0, 220)}` : ''}`); };

const env = windowEnv();
const projects = join(homedir(), '.claude', 'projects', realpathSync(FOLDER).replace(/[^A-Za-z0-9]/g, '-'));
const rosterOf = (pid) => { try { return JSON.parse(readFileSync(join(homedir(), '.claude', 'sessions', `${pid}.json`), 'utf8')); } catch { return null; } };
/** Whether an assistant record in that conversation's file says the word. */
const answered = (sid, word) => { try { return readFileSync(join(projects, `${sid}.jsonl`), 'utf8').split('\n').some((l) => l.includes('"type":"assistant"') && l.includes(word)); } catch { return false; } };

/**
 * A person's Claude Code in the folder: interactive, on a terminal of its own
 * (a pty, nothing on screen), opened and left silent until say() types into
 * it. Not `claude -p`: a script's takes no desk (QA's F8 on #94). The pid is
 * the pty's child, which is the roster's. The trust question a folder is asked
 * the first time is answered Yes (its second row on 2.1.346, No the first):
 * the folder is the probe's own.
 */
const PTY = `
import os, pty, sys, select, time
pid, fd = pty.fork()
if pid == 0:
    sh = os.environ.get('SHELL', '/bin/sh'); os.execvp(sh, [sh, '-c', 'exec claude'])
import fcntl, termios, struct
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 140, 0, 0))
print(pid, flush=True)
while True:
    r, _, _ = select.select([fd, 0], [], [])
    if fd in r:
        try: d = os.read(fd, 65536)
        except OSError: break
        if not d: break
        sys.stderr.buffer.write(d); sys.stderr.flush()
    if 0 in r:
        d = os.read(0, 65536)
        if not d: break
        for line in d.decode().split('\\n'):
            if line == '<trust>': os.write(fd, b'\\x1b[B'); time.sleep(0.5); os.write(fd, b'\\r')
            elif line: os.write(fd, line.encode()); time.sleep(0.5); os.write(fd, b'\\r')
os.kill(pid, 15)
`;
const person = async () => {
  const c = spawn('/usr/bin/python3', ['-c', PTY], { cwd: FOLDER, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let pid = null, screen = '';
  c.stdout.on('data', (d) => { pid ??= Number(String(d).trim()) || null; });
  c.stderr.on('data', (d) => { screen = (screen + d).slice(-20_000); });
  const plain = () => screen.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\s+/g, '');
  const listed = await until(async () => { if (/trustthisfolder/i.test(plain())) { screen = ''; c.stdin.write('<trust>\n'); } return rosterOf(pid)?.sessionId ?? null; }, 40_000);
  await sleep(3000);
  return { pid, listed, entrypoint: () => rosterOf(pid)?.entrypoint, sid: () => rosterOf(pid)?.sessionId ?? null, screen: plain, say: (t) => c.stdin.write(`${t}\n`), end: () => new Promise((r) => { if (c.exitCode !== null) return r(); c.once('exit', r); c.stdin.end(); }) };
};
/** A script's: `claude -p`, sent one message and kept open. */
const script = (word) => {
  const c = spawn(process.env.SHELL || '/bin/sh', ['-c', 'exec "$0" "$@"', 'claude', '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd: FOLDER, env, stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '';
  c.stdout.on('data', (d) => { buf += d; });
  c.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: `Reply with exactly: ${word}` } })}\n`);
  return { pid: c.pid, entrypoint: () => rosterOf(c.pid)?.entrypoint, replied: () => /"type":"result"/.test(buf), end: () => new Promise((r) => { c.once('exit', r); c.stdin.end(); setTimeout(() => c.kill('SIGTERM'), 5000); }) };
};

await j('/api/floor/browse', { host_id: HOST, path: FOLDER.replace(/\/[^/]+$/, '') }); await sleep(1500);
const took = await j('/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT });
row(took.ok === true, 'Take a desk on the scratch folder', JSON.stringify(took));
row(!!(await until(async () => (await desk())?.hosted?.held === 'floor')), 'its Claude Code runs (held by the floor), and nobody has spoken to it');
const own = await desk();
const mark = await lastId();

const asidesNow = () => (log().match(/stepped aside/g) ?? []).length;
const kept = async () => (await desk())?.hosted?.held === 'floor' && asidesNow() === 0;

console.log('a script speaks in the folder');
const sc = script('SCRIPT-ONE');
row(!!(await until(() => sc.replied())), 'a `claude -p` in the folder replied', `pid ${sc.pid}, entrypoint ${sc.entrypoint()}`);
await sleep(4000);
row(await kept(), 'and the desk is still the floor\'s');
await sc.end();

console.log('a person opens Claude Code in the folder, and then speaks in it');
const o = await person();
row(!!o.listed, 'an interactive Claude Code is open in the folder', `pid ${o.pid}, entrypoint ${o.entrypoint()}${o.listed ? '' : `, screen ${o.screen().slice(-160)}`}`);
await sleep(4000);
row(await kept(), 'opened and left silent, it takes nothing: the desk is still the floor\'s');
o.say('Reply with exactly: ASIDE-ONE');
row(!!(await until(() => answered(o.sid(), 'ASIDE-ONE'))), 'spoken in, it replied', o.sid() ?? o.screen().slice(-160));
row(!!(await until(() => /stepped aside for the conversation begun in its folder/.test(log()), 20_000)), 'the host says the desk stepped aside', log().split('\n').filter((l) => /stepped aside/.test(l)).at(-1));
const held = await until(async () => { const d = await desk(); return d?.hosted?.held === 'editor' && d.hosted.session_id === o.sid() ? d : null; }, 20_000);
row(!!held, 'the desk is held by the outside process, on its conversation', JSON.stringify((await desk())?.hosted ?? {}));
const got = await until(async () => (await since(mark)).find((t) => t.role === 'assistant' && t.text?.includes('ASIDE-ONE')), 20_000);
row(!!got, 'what was said there reaches the floor', JSON.stringify((await since(mark)).map((t) => [t.role, (t.text ?? '').slice(0, 40)])));
row(own?.hosted?.session_id !== o.sid(), 'and it was not the desk\'s own conversation', `${own?.hosted?.session_id} vs ${o.sid()}`);

// 0.19.9 (P1): the window it stepped aside for closes while another person's
// Claude Code is open and silent in the folder. Until then the desk, running
// nothing, followed the newest one in the folder, and moved to the silent one.
console.log('the window it stepped aside for closes, with a silent one still open in the folder');
const q = await person();
row(!!q.listed, 'a second interactive Claude Code is open in the folder, silent', `pid ${q.pid}, ${q.sid()}`);
await sleep(3000);
const oSid = o.sid();
await o.end();
await sleep(6000);
const stay = await desk();
row((stay?.hosted?.held ?? null) === null && stay?.hosted?.session_id === oSid, 'the one it stepped aside for closed: the desk stays on that conversation, not the silent one\'s', JSON.stringify(stay?.hosted ?? {}));
await q.end();
row(!!(await until(async () => (await desk())?.hosted?.held === null || (await desk())?.hosted?.held === undefined, 20_000)), 'the outside process gone, nothing holds the desk');

console.log('a desk that has been spoken to keeps its conversation');
const m2 = await lastId();
await j('/api/floor/chat', { channel: CH, agent: AGENT, text: 'Reply with exactly: DESK-TWO' });
row(!!(await until(async () => (await since(m2)).find((t) => t.role === 'assistant' && t.text?.includes('DESK-TWO')))), 'the floor\'s message is answered by the desk\'s own Claude Code');
await until(async () => !(await desk())?.working, 30_000);
const before = (await desk())?.hosted?.session_id;
const asides = asidesNow();
const o2 = await person();
o2.say('Reply with exactly: ASIDE-TWO');
row(!!(await until(() => answered(o2.sid(), 'ASIDE-TWO'))), 'a second one, spoken in, replied', o2.sid() ?? o2.screen().slice(-160));
await sleep(5000);
const after = await desk();
row(after?.hosted?.held === 'floor' && after.hosted.session_id === before && asidesNow() === asides, 'a second Claude Code in the folder now changes nothing: the desk stays the floor\'s, on its own conversation', JSON.stringify(after?.hosted ?? {}));
await o2.end();
process.exit(fails ? 1 : 0);
