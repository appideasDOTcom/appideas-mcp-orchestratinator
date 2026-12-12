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
 * The outside conversation is a second real Claude Code (`claude -p`, kept
 * open on stream-JSON) started in the folder: the roster lists it as an
 * interactive process like VS Code's, which is all the host reads. VS Code
 * itself is not driven: its window would be on the operator's screen.
 */
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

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

/** A second Claude Code in the folder, sent one message and kept open. */
const outside = (word) => {
  const c = spawn(process.env.SHELL || '/bin/sh', ['-c', 'exec "$0" "$@"', 'claude', '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd: FOLDER, stdio: ['pipe', 'pipe', 'ignore'] });
  let sid = null, replied = false;
  let buf = '';
  c.stdout.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      try { const m = JSON.parse(line); if (m.session_id) sid = m.session_id; if (m.type === 'result') replied = true; } catch { /* not JSON */ }
    }
  });
  c.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: `Reply with exactly: ${word}` } })}\n`);
  return { proc: c, sid: () => sid, replied: () => replied, end: () => new Promise((r) => { c.once('exit', r); c.stdin.end(); setTimeout(() => c.kill('SIGTERM'), 5000); }) };
};

await j('/api/floor/browse', { host_id: HOST, path: FOLDER.replace(/\/[^/]+$/, '') }); await sleep(1500);
const took = await j('/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT });
row(took.ok === true, 'Take a desk on the scratch folder', JSON.stringify(took));
row(!!(await until(async () => (await desk())?.hosted?.held === 'floor')), 'its Claude Code runs (held by the floor), and nobody has spoken to it');
const own = await desk();
const mark = await lastId();

console.log('a second Claude Code begins a conversation in the folder');
const o = outside('ASIDE-ONE');
row(!!(await until(() => o.replied(), 90_000)), 'the outside Claude Code replied', o.sid());
row(!!(await until(() => /stepped aside for the conversation begun in its folder/.test(log()), 20_000)), 'the host says the desk stepped aside', log().split('\n').filter((l) => /stepped aside/.test(l)).at(-1));
const held = await until(async () => { const d = await desk(); return d?.hosted?.held === 'editor' && d.hosted.session_id === o.sid() ? d : null; }, 20_000);
row(!!held, 'the desk is held by the outside process, on its conversation', JSON.stringify((await desk())?.hosted ?? {}));
const got = await until(async () => (await since(mark)).find((t) => t.role === 'assistant' && t.text?.includes('ASIDE-ONE')), 20_000);
row(!!got, 'what was said there reaches the floor', JSON.stringify((await since(mark)).map((t) => [t.role, (t.text ?? '').slice(0, 40)])));
row(own?.hosted?.session_id !== o.sid(), 'and it was not the desk\'s own conversation', `${own?.hosted?.session_id} vs ${o.sid()}`);
await o.end();
row(!!(await until(async () => (await desk())?.hosted?.held === null || (await desk())?.hosted?.held === undefined, 20_000)), 'the outside process gone, nothing holds the desk');

console.log('a desk that has been spoken to keeps its conversation');
const m2 = await lastId();
await j('/api/floor/chat', { channel: CH, agent: AGENT, text: 'Reply with exactly: DESK-TWO' });
row(!!(await until(async () => (await since(m2)).find((t) => t.role === 'assistant' && t.text?.includes('DESK-TWO')))), 'the floor\'s message is answered by the desk\'s own Claude Code');
await until(async () => !(await desk())?.working, 30_000);
const before = (await desk())?.hosted?.session_id;
const asides = (log().match(/stepped aside/g) ?? []).length;
const o2 = outside('ASIDE-TWO');
await until(() => o2.replied(), 90_000);
await sleep(5000);
const after = await desk();
row(after?.hosted?.held === 'floor' && after.hosted.session_id === before && (log().match(/stepped aside/g) ?? []).length === asides, 'a second Claude Code in the folder now changes nothing: the desk stays the floor\'s, on its own conversation', JSON.stringify(after?.hosted ?? {}));
await o2.end();
process.exit(fails ? 1 : 0);
